import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import express from "express";
import cors from "cors";
import { Server } from "socket.io";
import { loadConfig } from "./config.js";
import { clock as defaultClock } from "./clock.js";
import { loadDataKey, createCipher } from "./crypto.js";
import { openDatabase } from "./data/db.js";
import { createAudit } from "./audit.js";
import { createStats } from "./stats.js";
import { createMailer } from "./email.js";
import { createOtpService } from "./auth/otp.js";
import { createSessionStore } from "./auth/sessions.js";
import { createAccounts } from "./auth/accounts.js";
import { createDomains } from "./data/domains.js";
import { createPlanner } from "./data/planner.js";
import { createBoards } from "./data/boards.js";
import { createUserState, createReminders } from "./data/state.js";
import { createClassifier } from "./ai/classifier.js";
import { createCompanion } from "./ai/cat.js";
import { createHttpKit } from "./http/middleware.js";
import { createRealtime } from "./realtime.js";
import { createIngest } from "./whatsapp/ingest.js";
import { EncryptedSessionStore } from "./whatsapp/encrypted-store.js";
import { createWhatsAppManager } from "./whatsapp/manager.js";
import { createJobs } from "./jobs.js";
import { publicRoutes } from "./http/routes/public.js";
import { accountRoutes } from "./http/routes/account.js";
import { adminRoutes } from "./http/routes/admin.js";
import { memberRoutes } from "./http/routes/member.js";

/**
 * Builds the whole API (express + Socket.IO + jobs) without listening, so
 * tests can run it against temp dirs, a fake clock, a fake mailer, a fake AI
 * service and a fake WhatsApp bridge.
 *
 * options: { config | overrides, clock, fetch, mailer, WhatsAppService, onAiPayload, sweepMs }
 */
export async function createServer(options = {}) {
  const config = options.config || loadConfig(options.overrides || {});
  const clock = options.clock || defaultClock;
  const fetchImpl = options.fetch || globalThis.fetch;

  fs.mkdirSync(config.dataDir, { recursive: true });
  const cipher = createCipher(loadDataKey(config));
  const db = openDatabase(config.dbFile);
  const stats = createStats(clock);
  const audit = createAudit(db, clock);
  const mailer = options.mailer || createMailer(config, stats, fetchImpl);
  const otp = createOtpService({ db, clock, config });
  const sessions = createSessionStore({ db, clock, config });
  const accounts = createAccounts({ db, clock, config, audit, mailer, otp, sessions, cipher, fetchImpl });
  const domains = createDomains(db);
  const planner = createPlanner({ db, clock, cipher, domains });
  const boards = createBoards({ db, clock, publicUrl: () => config.publicAppUrl || config.corsOrigins[0] || "" });
  const userState = createUserState({ db, clock });
  const reminders = createReminders({ db, clock });
  const classifier = createClassifier({ config, stats, fetchImpl, onAiPayload: options.onAiPayload });
  const companion = createCompanion({ config, stats, fetchImpl });

  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxy);
  const server = http.createServer(app);
  const io = new Server(server, {
    cors: { origin: config.corsOrigins, credentials: true },
    // WebSockets ignore CORS: refuse foreign origins here so a cookie can't be ridden cross-site.
    allowRequest: (req, cb) => cb(null, !req.headers.origin || config.corsOrigins.includes(req.headers.origin)),
  });

  let manager = null;
  const realtime = createRealtime(io, {
    sessions, accounts, sweepMs: options.sweepMs,
    onUserConnected: (userId, sessionId, socket) => {
      socket.emit("wa:state", manager.state(userId, sessionId));
      manager.restoreIfNeeded(userId).catch(() => {});
    },
  });
  const ingest = createIngest({ db, cipher, clock, classifier, planner, emitter: realtime, config });
  const store = new EncryptedSessionStore({ dir: path.join(config.dataDir, "wa-sessions"), liveDir: config.waLiveDir, cipher });
  const ServiceClass = options.WhatsAppService || (await import("./whatsapp/client.js")).WhatsAppService;
  manager = createWhatsAppManager({ db, config, clock, audit, emitter: realtime, ingest, store, stats, ServiceClass });

  /** FR-22: everything stored for one account, and nothing from any other. */
  function buildExport(userId) {
    const user = accounts.byId(userId);
    const link = db.prepare("SELECT * FROM wa_links WHERE user_id = ?").get(userId);
    const messages = db.prepare("SELECT * FROM messages WHERE user_id = ? ORDER BY timestamp ASC").all(userId).map((m) => ({
      id: m.id, chatId: m.chat_id, chatName: m.chat_name, fromName: m.from_name, body: m.body_enc ? cipher.decrypt(m.body_enc) : null,
      timestamp: m.timestamp, receivedAt: m.received_at, fromMe: !!m.from_me,
    }));
    const items = planner.listAll(userId);
    return {
      format: "whatsplan-export-v1",
      exportedAt: new Date(clock.now()).toISOString(),
      profile: accounts.view(user),
      whatsapp: { linked: !!link?.linked_at, readOnly: link ? !!link.read_only : true, name: link?.name || null, number: link?.number || null, linkedAt: link?.linked_at || null },
      chatSettings: ingest.listChats(userId).map((c) => ({ id: c.id, name: c.name, isGroup: c.isGroup, aiEnabled: c.aiEnabled })),
      messages,
      planner: {
        meetings: items.filter((i) => i.type === "meeting"),
        tasks: items.filter((i) => i.type === "task"),
        announcements: items.filter((i) => i.type === "announcement"),
      },
      boards: boards.list(userId),
      reminders: reminders.list(userId),
      preferences: userState.all(userId),
      sessions: sessions.list(userId, null),
      auditEvents: db.prepare("SELECT id, type, at, ip, user_agent, detail FROM audit_events WHERE account_id = ? ORDER BY at DESC").all(userId)
        .map((r) => ({ id: r.id, type: r.type, at: r.at, ip: r.ip || "", userAgent: r.user_agent || "", detail: r.detail ?? null })),
    };
  }

  /** FR-23: unlink, end every session, erase all data; one content-free entry remains. */
  async function eraseAccount(user) {
    await manager.eraseAccount(user.id);
    sessions.endAll(user.id);
    realtime.endUser(user.id);
    db.prepare("DELETE FROM users WHERE id = ?").run(user.id); // cascades to every user-owned table
    audit.eraseAccount(user.id);
    audit.log(user.id, "account_deleted", null);
  }

  const kit = createHttpKit({ config, sessions, accounts, audit, stats });
  app.use(kit.securityHeaders);
  app.use(cors({ origin: (origin, cb) => cb(null, !origin || kit.allowedOrigin(origin)), credentials: true }));
  app.use(express.json({ limit: "300kb" }));
  app.use(kit.originGuard);
  app.get("/health", (req, res) => res.json({ ok: true }));
  app.use(kit.authenticate);
  app.use("/api", publicRoutes({ boards }));
  app.use("/api", accountRoutes({ kit, accounts, sessions, audit, realtime, buildExport, eraseAccount }));
  app.use("/api", adminRoutes({ kit, db, config, audit, stats, manager, classifier, domains }));
  app.use("/api", memberRoutes({ kit, accounts, manager, ingest, planner, domains, boards, userState, reminders, classifier, companion, audit, clock }));
  app.use((req, res) => res.status(404).json({ error: "Not found", code: "NOT_FOUND" }));
  app.use(kit.errorHandler);

  const jobs = createJobs({ db, config, clock, audit, sessions, cipher, reminders, emitter: realtime, manager });

  return {
    app, server, io, db, config, cipher, jobs,
    deps: { accounts, sessions, audit, otp, planner, boards, ingest, manager, realtime, classifier, domains, reminders, stats, store },
    listen(port = config.port) {
      return new Promise((resolve) => server.listen(port, () => resolve(server.address().port)));
    },
    async close() {
      jobs.stop();
      realtime.stop();
      await manager.shutdownAll();
      await new Promise((resolve) => io.close(() => resolve()));
      if (server.listening) await new Promise((resolve) => server.close(() => resolve()));
      db.close();
    },
  };
}
