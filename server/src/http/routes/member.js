import express from "express";
import { ctxOf, wrap } from "../middleware.js";
import { E } from "../errors.js";
import { COLLECTIONS } from "../../data/planner.js";

/**
 * Everything that touches a user's own content. Administrator sessions are
 * refused here (FR-27); every query is scoped to req.user.id (NFR-09).
 */
export function memberRoutes({ kit, accounts, manager, ingest, planner, domains, boards, userState, reminders, classifier, companion, audit, clock }) {
  const r = express.Router();
  const { fields, requireStepUp } = kit;
  r.use(kit.requireMember);

  const chatOr404 = (req) => {
    const chat = ingest.getChat(req.user.id, req.params.id);
    if (!chat) throw E.notFound("Chat not found");
    return chat;
  };

  /* ── WhatsApp link (FR-06 – FR-08, NFR-23) ── */
  r.get("/whatsapp", wrap(async (req, res) => {
    // Only the web app brings an evicted link back; a status read from the
    // extension (bearer token) must not wake a headless Chromium.
    if (req.authKind !== "bearer") await manager.restoreIfNeeded(req.user.id);
    res.json(manager.state(req.user.id, req.session.id));
  }));

  r.post("/whatsapp/link", wrap(async (req, res) => {
    if (!accounts.view(req.user).privacyAcceptedAt) throw E.privacy();
    res.json(await manager.link(req.user.id, req.session.id, ctxOf(req)));
  }));

  r.post("/whatsapp/unlink", wrap(async (req, res) => res.json(await manager.unlink(req.user.id, ctxOf(req)))));

  r.put("/whatsapp/read-only", fields("readOnly"), (req, res, next) => {
    if (typeof req.body.readOnly !== "boolean") return next(E.validation("readOnly", "type", "readOnly must be true or false"));
    if (!req.body.readOnly && !kit.isStepUp(req)) return next(E.stepUp());
    res.json(manager.setReadOnly(req.user.id, req.body.readOnly, ctxOf(req)));
  });

  /* ── chats (FR-09, FR-11) ── */
  r.get("/chats", (req, res) => {
    manager.ensureChatsSynced(req.user.id);
    res.json(ingest.listChats(req.user.id));
  });

  r.patch("/chats/:id", fields("aiEnabled"), (req, res, next) => {
    const on = req.body.aiEnabled;
    if (typeof on !== "boolean") return next(E.validation("aiEnabled", "type", "aiEnabled must be true or false"));
    const chat = chatOr404(req);
    if (on && !kit.isStepUp(req)) return next(E.stepUp()); // FR-10
    const updated = ingest.setAi(req.user.id, chat.id, on);
    if (on !== chat.aiEnabled) audit.log(req.user.id, on ? "ai_reading_on" : "ai_reading_off", ctxOf(req), chat.name);
    // UC-04 step 5: load the chat's recent history (it may never have been
    // opened); refreshMessages then classifies what is inside the retention window.
    if (on) manager.refreshMessages(req.user.id, chat.id).catch(() => {});
    res.json(updated);
  });

  r.get("/chats/:id/messages", wrap(async (req, res) => {
    const chat = chatOr404(req);
    const cached = ingest.messages(req.user.id, chat.id);
    if (cached.length) {
      res.json(cached);
      manager.refreshMessages(req.user.id, chat.id).catch((e) => console.warn("[wa] history load failed:", e.message));
      return;
    }
    await manager.refreshMessages(req.user.id, chat.id).catch((e) => console.warn("[wa] history load failed:", e.message));
    res.json(ingest.messages(req.user.id, chat.id));
  }));

  r.post("/chats/:id/messages", fields("text"), wrap(async (req, res) => {
    const chat = chatOr404(req);
    res.json(await manager.send(req.user.id, chat.id, req.body.text));
  }));

  /* ── planner (FR-12 – FR-18) ── */
  for (const [col, type] of Object.entries(COLLECTIONS)) {
    r.get(`/${col}`, (req, res) => res.json(planner.list(req.user.id, type)));
    r.patch(`/${col}/:id`, (req, res) => res.json(planner.patch(req.user.id, type, req.params.id, req.body)));
    r.delete(`/${col}/:id`, (req, res) => { planner.remove(req.user.id, type, req.params.id); res.json({ ok: true }); });
  }

  r.get("/items/:type/:id/source", (req, res, next) => {
    if (!Object.values(COLLECTIONS).includes(req.params.type)) return next(E.notFound("Unknown item type"));
    res.json(planner.source(req.user.id, req.params.type, req.params.id));
  });

  r.get("/meeting-domains", (req, res) => res.json({ domains: domains.list() }));

  // Sorter tester: classifies the user's own typed text and stores nothing.
  r.post("/classify", fields("text", "chatName", "author"), wrap(async (req, res) => {
    const text = typeof req.body.text === "string" ? req.body.text.trim() : "";
    if (!text || text.length > 4000) throw E.validation("text", "invalid", "Type a message to test (max 4000 characters)");
    const { source, ...classification } = await classifier.classify({
      id: "test", body: text, timestamp: clock.now(), fromName: String(req.body.author || "Tester"), chatName: String(req.body.chatName || "Sorter test"),
    });
    res.json({ classification: { ...classification, source } });
  }));

  /* ── boards (FR-19, FR-20) ── */
  r.get("/boards", (req, res) => res.json(boards.list(req.user.id)));
  r.put("/boards/:id", (req, res) => res.json(boards.put(req.user.id, req.params.id, req.body)));
  r.delete("/boards/:id", (req, res) => { boards.remove(req.user.id, req.params.id); res.json({ ok: true }); });
  r.post("/boards/:id/share", (req, res) => {
    const out = boards.share(req.user.id, req.params.id);
    audit.log(req.user.id, "board_shared", ctxOf(req));
    res.json(out);
  });
  r.delete("/boards/:id/share", (req, res) => {
    boards.unshare(req.user.id, req.params.id);
    audit.log(req.user.id, "board_unshared", ctxOf(req));
    res.json({ ok: true });
  });

  /* ── preferences, gamification, reminders, companion (FR-26) ── */
  r.get("/state/:key", (req, res) => res.json(userState.get(req.user.id, req.params.key)));
  r.put("/state/:key", (req, res) => res.json(userState.put(req.user.id, req.params.key, req.body)));

  r.get("/reminders", (req, res) => res.json(reminders.list(req.user.id)));
  r.post("/reminders", fields("text", "at"), (req, res) => res.json(reminders.create(req.user.id, req.body)));
  r.delete("/reminders/:id", (req, res) => { reminders.remove(req.user.id, req.params.id); res.json({ ok: true }); });

  r.post("/cat/chat", fields("messages"), wrap(async (req, res) => res.json(await companion.reply(req.body.messages))));

  return r;
}
