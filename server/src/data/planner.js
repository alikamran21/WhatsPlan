import { sha256 } from "../crypto.js";
import { E } from "../http/errors.js";

export const COLLECTIONS = { meetings: "meeting", tasks: "task", announcements: "announcement" };
const PREFIX = { meeting: "mtg", task: "task", announcement: "ann" };

/** NFR-10: the only fields a client may change, per item type. */
const EDITABLE = {
  meeting: { title: "text", datetime: "when", location: "text", link: "text", done: "bool", pinned: "bool", incomplete: "bool" },
  task: { description: "text", assignee: "text", due: "when", priority: "priority", done: "bool", pinned: "bool", incomplete: "bool" },
  announcement: { text: "text", pinned: "bool", done: "bool" },
};

function coerce(kind, field, v) {
  if (kind === "bool") {
    if (typeof v !== "boolean") throw E.validation(field, "type", `${field} must be true or false`);
    return v ? 1 : 0;
  }
  if (kind === "priority") {
    if (!["low", "medium", "high"].includes(v)) throw E.validation(field, "type", "priority must be low, medium or high");
    return v;
  }
  if (typeof v !== "string") throw E.validation(field, "type", `${field} must be text`);
  if (v.length > (kind === "when" ? 64 : 2000)) throw E.validation(field, "too_long", `${field} is too long`);
  return v;
}

/**
 * Planner items (FR-12 – FR-18). Items never copy the source message text;
 * the source view reads the stored message while it exists (FR-17, FR-21).
 */
export function createPlanner({ db, clock, cipher, domains }) {
  const view = (r) => {
    const base = {
      id: r.id, type: r.type, chatId: r.chat_id || "", chatName: r.chat_name || "", author: r.author || "",
      messageId: r.message_id || null, source: r.source, confidence: r.confidence,
      incomplete: !!r.incomplete, pinned: !!r.pinned, done: !!r.done, createdAt: r.created_at, updatedAt: r.updated_at,
    };
    if (r.type === "meeting") {
      return { ...base, title: r.title || "", datetime: r.datetime || "", location: r.location || "", link: r.link || "", linkApproved: domains.isApproved(r.link) };
    }
    if (r.type === "task") {
      return { ...base, description: r.description || "", assignee: r.assignee || "", due: r.due || "", priority: r.priority || "medium" };
    }
    return { ...base, text: r.text || "" };
  };
  const get = (userId, type, id) => db.prepare("SELECT * FROM items WHERE user_id = ? AND type = ? AND id = ?").get(userId, type, id);

  return {
    view,
    list(userId, type) {
      return db.prepare("SELECT * FROM items WHERE user_id = ? AND type = ? ORDER BY created_at DESC").all(userId, type).map(view);
    },
    listAll(userId) {
      return db.prepare("SELECT * FROM items WHERE user_id = ? ORDER BY created_at DESC").all(userId).map(view);
    },

    patch(userId, type, id, body) {
      const allowed = EDITABLE[type];
      const fields = {};
      for (const [k, v] of Object.entries(body || {})) {
        if (!allowed[k]) throw E.unknownField(k);
        fields[k] = coerce(allowed[k], k, v);
      }
      if (!get(userId, type, id)) throw E.notFound("Item not found");
      const keys = Object.keys(fields);
      if (keys.length) {
        db.prepare(`UPDATE items SET ${keys.map((k) => `${k} = ?`).join(", ")}, updated_at = ? WHERE user_id = ? AND type = ? AND id = ?`)
          .run(...keys.map((k) => fields[k]), clock.now(), userId, type, id);
      }
      return view(get(userId, type, id));
    },

    remove(userId, type, id) {
      const r = db.prepare("DELETE FROM items WHERE user_id = ? AND type = ? AND id = ?").run(userId, type, id);
      if (!Number(r.changes)) throw E.notFound("Item not found");
    },

    /** Store the planner item for a classified message. Returns the view, or null for chatter. */
    apply(userId, msg, cls) {
      if (!cls || cls.category === "chatter" || !PREFIX[cls.category]) return null;
      const type = cls.category;
      const id = `${PREFIX[type]}_${sha256(msg.id).slice(0, 24)}`;
      const now = clock.now();
      const firstLine = String(msg.body || "").split("\n")[0].slice(0, 200);
      const row = {
        title: null, description: null, text: null, datetime: null, location: null, link: null, assignee: null, due: null, priority: null,
        incomplete: 0,
      };
      if (type === "meeting") {
        Object.assign(row, { title: cls.title || "Untitled meeting", datetime: cls.datetime || "", location: cls.location || "", link: cls.link || "",
          incomplete: cls.incomplete || !/T\d{2}:\d{2}/.test(cls.datetime || "") ? 1 : 0 });
      } else if (type === "task") {
        Object.assign(row, { description: cls.summary || cls.title || firstLine, assignee: cls.assignee || "", due: cls.due || "",
          priority: cls.priority || "medium", incomplete: cls.incomplete || !cls.due ? 1 : 0 });
      } else {
        Object.assign(row, { text: cls.summary || firstLine });
      }
      db.prepare(`INSERT OR IGNORE INTO items (user_id, id, type, chat_id, chat_name, author, message_id, source, confidence,
                    incomplete, pinned, done, title, description, text, datetime, location, link, assignee, due, priority, created_at, updated_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(userId, id, type, msg.chatId, msg.chatName || "", msg.fromName || "", msg.id, cls.source || "keyword", Number(cls.confidence) || 0.5,
          row.incomplete, row.title, row.description, row.text, row.datetime, row.location, row.link, row.assignee, row.due, row.priority,
          msg.timestamp || now, now);
      return view(get(userId, type, id));
    },

    /** FR-17: where an item came from, with the original text while it is still stored. */
    source(userId, type, id) {
      const item = get(userId, type, id);
      if (!item) throw E.notFound("Item not found");
      const m = item.message_id
        ? db.prepare("SELECT * FROM messages WHERE user_id = ? AND id = ?").get(userId, item.message_id)
        : null;
      const text = m?.body_enc ? cipher.decrypt(m.body_enc) : null;
      return { chatName: item.chat_name || "", author: item.author || "", text, purged: text === null, receivedAt: m ? m.received_at : null };
    },
  };
}
