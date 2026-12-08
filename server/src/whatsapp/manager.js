import fs from "node:fs";
import path from "node:path";
import { E } from "../http/errors.js";

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms).unref?.())]);

/**
 * One WhatsApp link per WhatsPlan account (FR-06 – FR-08, NFR-16, NFR-25).
 * Each account has its own service / headless Chromium, so one account's crash
 * never touches another's. Services are created lazily: when the account's
 * browser connects (socket) or calls GET /api/whatsapp, a stored encrypted
 * session is restored without a new scan. Idle services (no open socket for
 * 30 min) are shut down without unlinking.
 */
export function createWhatsAppManager({ db, config, clock, audit, emitter, ingest, store, stats, ServiceClass }) {
  const services = new Map(); // userId -> service
  const requestedBy = new Map(); // userId -> session id that asked for the QR (FR-06)
  const linkCtx = new Map(); // userId -> { ip, userAgent } of the link request (for the audit entry)
  const idleSince = new Map();

  const clientId = (userId) => `u${String(userId).replace(/[^A-Za-z0-9]/g, "")}`;
  const sessionName = (userId) => `RemoteAuth-${clientId(userId)}`;
  const getLink = (userId) => db.prepare("SELECT * FROM wa_links WHERE user_id = ?").get(userId);
  const ensureLink = (userId) =>
    db.prepare("INSERT OR IGNORE INTO wa_links (user_id, read_only, updated_at) VALUES (?, 1, ?)").run(userId, clock.now());
  const hasStoredSession = (userId) => store.sessionExists({ session: sessionName(userId) });

  function state(userId, sessionId = null) {
    const svc = services.get(userId);
    const link = getLink(userId);
    const linked = !!link?.linked_at;
    const base = svc ? svc.state() : { status: linked ? "disconnected" : "not_linked", qr: null, me: null, error: null };
    return {
      status: base.status,
      qr: svc && base.qr && sessionId && requestedBy.get(userId) === sessionId ? base.qr : null,
      readOnly: link ? !!link.read_only : true,
      me: base.me || (linked ? { name: link.name || null, number: link.number || null } : null),
      error: base.error || null,
    };
  }

  /** QR only to the requesting session; everyone else gets the state without it. */
  function publish(userId) {
    const req = requestedBy.get(userId) || null;
    emitter.toUser(userId, "wa:state", state(userId, null), { exceptSession: req });
    if (req) emitter.toSession(req, "wa:state", state(userId, req));
  }

  function create(userId) {
    const svc = new ServiceClass({ userId, clientId: clientId(userId), config, store });
    svc.on("state", () => publish(userId));
    svc.on("linked", (me) => {
      ensureLink(userId);
      const first = !getLink(userId)?.linked_at;
      db.prepare("UPDATE wa_links SET name = ?, number = ?, linked_at = COALESCE(linked_at, ?), updated_at = ? WHERE user_id = ?")
        .run(me?.name || null, me?.number || null, clock.now(), clock.now(), userId);
      if (first) audit.log(userId, "whatsapp_linked", linkCtx.get(userId) || null);
      publish(userId);
    });
    svc.on("chats", (chats) => { try { ingest.upsertChats(userId, chats); } catch (e) { stats.error("whatsapp"); console.warn("[wa] chat store failed:", e.message); } });
    svc.on("message", (m) => ingest.handleIncoming(userId, m).catch((e) => { stats.error("whatsapp"); console.warn("[wa] message failed:", e.message); }));
    svc.on("logged_out", () => {
      // Device removed on the phone: nothing to sign out, just wipe what we hold.
      wipe(userId).then(() => { audit.log(userId, "whatsapp_unlinked", null, "removed on phone"); publish(userId); }).catch(() => {});
    });
    svc.on("error", () => stats.error("whatsapp"));
    services.set(userId, svc);
    return svc;
  }

  async function wipe(userId) {
    const svc = services.get(userId);
    if (svc?.running) await svc.shutdown({ persist: false }).catch(() => {});
    services.delete(userId);
    requestedBy.delete(userId);
    await store.delete({ session: sessionName(userId) });
    for (const dir of [sessionName(userId), `wwebjs_temp_session_${clientId(userId)}`]) {
      await fs.promises.rm(path.join(config.waLiveDir, dir), { recursive: true, force: true }).catch(() => {});
    }
    await fs.promises.rm(path.join(config.waLiveDir, `${sessionName(userId)}.zip`), { force: true }).catch(() => {});
    db.prepare("DELETE FROM messages WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM chats WHERE user_id = ?").run(userId);
    db.prepare("UPDATE wa_links SET name = NULL, number = NULL, linked_at = NULL, read_only = 1, updated_at = ? WHERE user_id = ?").run(clock.now(), userId);
  }

  const api = {
    state,
    clientId,
    sessionName,

    /** Start-up: bring every stored link back (staggered), so WhatsApp keeps
     *  listening while nobody has the site open and the app is ready sooner. */
    async restoreAll({ gapMs = 10_000 } = {}) {
      const ids = db.prepare("SELECT user_id FROM wa_links WHERE linked_at IS NOT NULL").all().map((r) => r.user_id);
      let n = 0;
      for (const id of ids) {
        if (services.has(id) || !(await hasStoredSession(id))) continue;
        setTimeout(() => this.restoreIfNeeded(id).catch(() => {}), n++ * gapMs).unref?.();
      }
      return n;
    },

    async restoreIfNeeded(userId) {
      if (services.has(userId) || !(await hasStoredSession(userId))) return;
      if (services.has(userId)) return;
      create(userId).start({ restoring: true }).catch(() => stats.error("whatsapp"));
    },

    async link(userId, sessionId, ctx) {
      ensureLink(userId);
      requestedBy.set(userId, sessionId);
      linkCtx.set(userId, ctx);
      const svc = services.get(userId) || create(userId);
      if (!svc.running && svc.status !== "linked") {
        const restoring = await hasStoredSession(userId);
        svc.start({ restoring }).catch(() => stats.error("whatsapp"));
      }
      publish(userId);
      return state(userId, sessionId);
    },

    /** FR-07. Always deletes the session files; phoneCleanup=true if WhatsApp couldn't be told. */
    async unlink(userId, ctx) {
      const hadLink = !!getLink(userId)?.linked_at || (await hasStoredSession(userId));
      let svc = services.get(userId);
      let reached = false;
      try {
        if (!svc && (await hasStoredSession(userId))) {
          // Evicted while idle: bring it back just long enough to sign the device out.
          svc = create(userId);
          await svc.start({ restoring: true });
          await withTimeout(new Promise((res, rej) => {
            const check = (st) => {
              if (st.status === "linked") { svc.off("state", check); res(); }
              else if (["waiting_for_scan", "not_linked", "disconnected"].includes(st.status)) { svc.off("state", check); rej(new Error(st.status)); }
            };
            if (svc.status === "linked") res(); else svc.on("state", check);
          }), 40_000);
        }
        if (svc && svc.status === "linked") reached = await svc.logout(15_000);
      } catch { /* unreachable — files are still deleted below */ }
      await wipe(userId);
      if (hadLink) audit.log(userId, "whatsapp_unlinked", ctx);
      publish(userId);
      return { ok: true, phoneCleanup: hadLink && !reached };
    },

    setReadOnly(userId, readOnly, ctx) {
      ensureLink(userId);
      db.prepare("UPDATE wa_links SET read_only = ?, updated_at = ? WHERE user_id = ?").run(readOnly ? 1 : 0, clock.now(), userId);
      audit.log(userId, "read_only_changed", ctx, readOnly ? "on" : "off");
      publish(userId);
      return state(userId, null);
    },

    /** FR-08 / NFR-25: only user-typed text, never while read-only, at most 20 per hour. */
    async send(userId, chatId, text) {
      if (typeof text !== "string" || !text.trim() || text.length > 4096) throw E.validation("text", "invalid", "Type a message (max 4096 characters)");
      const link = getLink(userId);
      if (!link || link.read_only) throw E.readOnly();
      const sent = db.prepare("SELECT COUNT(*) AS n FROM wa_sends WHERE user_id = ? AND at > ?").get(userId, clock.now() - 3_600_000).n;
      if (sent >= config.sendLimitPerHour) throw E.rateLimited(`At most ${config.sendLimitPerHour} messages an hour can be sent from WhatsPlan`);
      const svc = services.get(userId);
      if (!svc || svc.status !== "linked") throw E.waNotLinked();
      const id = await svc.sendMessage(chatId, text);
      db.prepare("INSERT INTO wa_sends (user_id, at) VALUES (?, ?)").run(userId, clock.now());
      return { id };
    },

    async refreshMessages(userId, chatId) {
      const svc = services.get(userId);
      if (svc && svc.status === "linked") {
        const fetched = await svc.refreshMessages(chatId, 40);
        const stored = ingest.storeFetched(userId, fetched);
        if (fetched.length) console.log(`[wa] ${String(userId).slice(0, 8)} history: ${stored} new of ${fetched.length} saved`);
      }
      // Stored messages of an AI-reading chat that were never classified (history
      // loaded after the switch was turned on) go to the planner too (UC-04).
      if (ingest.aiEnabled(userId, chatId)) ingest.classifyBacklog(userId, chatId).catch(() => {});
    },

    ensureChatsSynced(userId) { services.get(userId)?.ensureChatsSynced?.(); },

    /** Called by the deletion flow (FR-23). */
    async eraseAccount(userId) {
      const r = await api.unlink(userId, null).catch(() => ({ phoneCleanup: true }));
      linkCtx.delete(userId);
      return r;
    },

    /** Shut down services whose account has had no open socket for waIdleMs. */
    evictIdle(isUserConnected) {
      if (!config.waIdleMs) return; // default: keep links connected
      const now = clock.now();
      for (const [userId, svc] of services) {
        if (isUserConnected(userId)) { idleSince.delete(userId); continue; }
        if (!idleSince.has(userId)) idleSince.set(userId, now);
        if (now - idleSince.get(userId) >= config.waIdleMs) {
          idleSince.delete(userId);
          services.delete(userId);
          requestedBy.delete(userId);
          svc.shutdown({ persist: svc.status === "linked" }).catch(() => {});
        }
      }
    },

    counts() {
      let activeLinks = 0;
      let reconnecting = 0;
      for (const svc of services.values()) {
        if (svc.status === "linked") activeLinks++;
        else if (svc.status === "reconnecting") reconnecting++;
      }
      return { activeLinks, reconnecting };
    },

    async shutdownAll() {
      await Promise.allSettled([...services.values()].map((s) => s.shutdown({ persist: s.status === "linked" })));
      services.clear();
    },
  };
  return api;
}
