/**
 * Stores what the WhatsApp bridge delivers (message text and chat previews
 * encrypted — NFR-08) and classifies messages only from chats with AI reading
 * on (FR-09). The flag is re-read right before and after the AI call, so
 * switching it off takes effect within seconds (FR-11).
 */
export function createIngest({ db, cipher, clock, classifier, planner, emitter, config }) {
  const chatView = (r) => ({
    id: r.id, name: r.name, isGroup: !!r.is_group,
    lastMessage: r.last_message_enc ? cipher.decrypt(r.last_message_enc) : null,
    timestamp: r.timestamp, unread: r.unread, aiEnabled: !!r.ai_enabled,
  });
  const msgView = (r) => ({
    id: r.id, chatId: r.chat_id, fromName: r.from_name || "", body: r.body_enc ? cipher.decrypt(r.body_enc) : "",
    timestamp: r.timestamp, fromMe: !!r.from_me,
  });
  const getChatRow = (userId, chatId) => db.prepare("SELECT * FROM chats WHERE user_id = ? AND id = ?").get(userId, chatId);

  const upsertChat = db.prepare(`
    INSERT INTO chats (user_id, id, name, is_group, last_message_enc, last_message_at, timestamp, unread, ai_enabled)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
    ON CONFLICT(user_id, id) DO UPDATE SET
      name = excluded.name, is_group = excluded.is_group,
      last_message_enc = COALESCE(excluded.last_message_enc, chats.last_message_enc),
      last_message_at = COALESCE(excluded.last_message_at, chats.last_message_at),
      timestamp = MAX(chats.timestamp, excluded.timestamp),
      unread = excluded.unread`);

  const insertMsg = db.prepare(`
    INSERT OR IGNORE INTO messages (user_id, id, chat_id, chat_name, from_name, body_enc, timestamp, received_at, from_me)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);

  function storeMessage(userId, m) {
    // never file messages under a broken key (one bad id would swallow every later message)
    if (!m?.id || !m.chatId || /^(undefined|null|[object Object])$/.test(String(m.id))) return false;
    const now = clock.now();
    const r = insertMsg.run(userId, String(m.id), String(m.chatId), m.chatName || "", m.fromName || "",
      m.body ? cipher.encrypt(m.body) : null, Number(m.timestamp) || now, now, m.fromMe ? 1 : 0);
    if (!Number(r.changes)) return false;
    const existing = getChatRow(userId, m.chatId);
    upsertChat.run(userId, String(m.chatId), m.chatName || existing?.name || "Chat", m.isGroup ? 1 : 0,
      m.body ? cipher.encrypt(m.body) : null, m.body ? now : null, Number(m.timestamp) || now, existing?.unread ?? 0);
    return true;
  }

  /**
   * "you" | "everyone" | "others". Deterministic rules first: a 1-on-1 chat or
   * an @mention of the owner is theirs. In a group the AI judges; the keyword
   * fallback treats a task that @mentions only other people, or a first-person
   * plan ("I have a meeting…"), as someone else's.
   */
  function audienceOf(userId, m, cls) {
    if (m.fromMe) return "you";
    const body = String(m.body || "");
    if (m.mentionsMe || /(^|[^\w@])@You\b/.test(body)) return "you";
    const isGroup = typeof m.isGroup === "boolean" ? m.isGroup : !!api.getChat(userId, String(m.chatId))?.isGroup;
    if (!isGroup) return "you";
    if (cls.source === "ai") return cls.for || "everyone";
    if (cls.category === "task" && /(^|\s)@(?!You\b)[\p{L}\w]/u.test(body)) return "others";
    if ((cls.category === "meeting" || cls.category === "task") && /^\s*(i|i'm|im|i have|i've|my)\b/i.test(body)) return "others";
    return "everyone";
  }

  const backlogRunning = new Set(); // "<user>:<chat>" being classified right now
  const api = {
    chatView,
    listChats(userId) {
      return db.prepare("SELECT * FROM chats WHERE user_id = ? ORDER BY timestamp DESC").all(userId).map(chatView);
    },
    getChat(userId, chatId) {
      const r = getChatRow(userId, chatId);
      return r ? chatView(r) : null;
    },
    aiEnabled(userId, chatId) {
      return !!db.prepare("SELECT ai_enabled FROM chats WHERE user_id = ? AND id = ?").get(userId, chatId)?.ai_enabled;
    },
    setAi(userId, chatId, enabled) {
      db.prepare("UPDATE chats SET ai_enabled = ? WHERE user_id = ? AND id = ?").run(enabled ? 1 : 0, userId, chatId);
      return api.getChat(userId, chatId);
    },
    messages(userId, chatId) {
      return db.prepare("SELECT * FROM messages WHERE user_id = ? AND chat_id = ? ORDER BY timestamp ASC").all(userId, chatId).map(msgView);
    },

    /** Chat list sync from the bridge. */
    upsertChats(userId, chats) {
      const now = clock.now();
      for (const c of chats || []) {
        if (!c?.id) continue;
        upsertChat.run(userId, String(c.id), String(c.name || "Chat").slice(0, 200), c.isGroup ? 1 : 0,
          c.lastMessage ? cipher.encrypt(c.lastMessage) : null, c.lastMessage ? now : null, Number(c.timestamp) || 0, Number(c.unread) || 0);
        emitter.toUser(userId, "chat", api.getChat(userId, String(c.id)));
      }
    },

    /** History fetched when a chat is opened: stored, not auto-classified. */
    storeFetched(userId, msgs) {
      // Only history inside the retention window is kept (FR-21, data
      // minimisation): opening a chat must not copy days-old messages from
      // people who never chose WhatsPlan onto the server.
      const cutoff = clock.now() - config.retentionHours * 3_600_000;
      let stored = 0;
      for (const m of msgs || []) {
        if (Number(m.timestamp) < cutoff) continue;
        if (storeMessage(userId, m)) { stored++; emitter.toUser(userId, "message", msgView(db.prepare("SELECT * FROM messages WHERE user_id = ? AND id = ?").get(userId, String(m.id)))); }
      }
      return stored;
    },

    async handleIncoming(userId, m) {
      if (!storeMessage(userId, m)) return;
      emitter.toUser(userId, "message", msgView(db.prepare("SELECT * FROM messages WHERE user_id = ? AND id = ?").get(userId, String(m.id))));
      emitter.toUser(userId, "chat", api.getChat(userId, String(m.chatId)));
      await api.maybeClassify(userId, m);
    },

    async maybeClassify(userId, m) {
      if (!m.body || (m.fromMe && !config.classifyOwn)) return null;
      const allowed = () => api.aiEnabled(userId, String(m.chatId));
      if (!allowed()) return null; // FR-09: nothing leaves the server for this chat
      const cls = await classifier.classify(m, { isAllowed: allowed });
      if (!cls || !allowed()) return null; // FR-11: switched off while the call was in flight
      // Who is it for? The planner is personal: other people's plans stay out.
      const audience = audienceOf(userId, m, cls);
      const others = audience === "others" && cls.category !== "chatter";
      db.prepare("UPDATE messages SET classified = 1, category = ? WHERE user_id = ? AND id = ?")
        .run(others ? "others" : cls.category, userId, String(m.id));
      if (others) return { ...cls, for: "others" };
      if (cls.category === "task" && audience === "you") cls.assignee = "You";
      const item = planner.apply(userId, m, cls);
      if (item) emitter.toUser(userId, "item", { type: item.type, item });
      return cls;
    },

    /** UC-04 step 5: classify stored messages still inside the retention window. */
    async classifyBacklog(userId, chatId, limit = 20) {
      const key = `${userId}:${chatId}`;
      if (backlogRunning.has(key)) return; // already classifying this chat
      backlogRunning.add(key);
      try { await runBacklog(userId, chatId, limit); } finally { backlogRunning.delete(key); }
    },
  };

  async function runBacklog(userId, chatId, limit) {
    const rows = db.prepare(`SELECT * FROM messages WHERE user_id = ? AND chat_id = ? AND classified = 0 AND body_enc IS NOT NULL
                             ORDER BY timestamp DESC LIMIT ?`).all(userId, chatId, limit).reverse();
    for (const r of rows) {
      await new Promise((res) => setImmediate(res));
      if (!api.aiEnabled(userId, chatId)) return;
      await api.maybeClassify(userId, {
        id: r.id, chatId: r.chat_id, chatName: r.chat_name, fromName: r.from_name, body: cipher.decrypt(r.body_enc),
        timestamp: r.timestamp, fromMe: !!r.from_me,
      }).catch((e) => console.warn("[ingest] backlog classify failed:", e.message));
    }
  }

  return api;
}
