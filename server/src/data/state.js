import { newId } from "../crypto.js";
import { E } from "../http/errors.js";

/**
 * NFR-10: per-document field allowlists for /api/state/:key.
 * One visual style only (product decision 2026-12-08), so no theme fields.
 */
const DOCS = {
  gamification: ["earned", "streak", "completed"],
  preferences: ["density", "reduceMotion", "sound", "notifications", "companionEnabled", "companionCorner"],
};
const MAX_DOC_BYTES = 64 * 1024;

export function createUserState({ db, clock }) {
  return {
    keys: Object.keys(DOCS),
    get(userId, key) {
      if (!DOCS[key]) throw E.notFound("Unknown document");
      const r = db.prepare("SELECT doc FROM state WHERE user_id = ? AND key = ?").get(userId, key);
      return r ? JSON.parse(r.doc) : null;
    },
    put(userId, key, body) {
      const allowed = DOCS[key];
      if (!allowed) throw E.notFound("Unknown document");
      if (!body || typeof body !== "object" || Array.isArray(body)) throw E.validation("body", "type", "Expected an object");
      const doc = {};
      for (const [k, v] of Object.entries(body)) {
        if (k === "id") continue; // echoed back by older clients
        if (!allowed.includes(k)) throw E.unknownField(k);
        doc[k] = v;
      }
      const json = JSON.stringify(doc);
      if (Buffer.byteLength(json) > MAX_DOC_BYTES) throw E.validation("body", "too_large", "Document too large");
      db.prepare(`INSERT INTO state (user_id, key, doc, updated_at) VALUES (?, ?, ?, ?)
                  ON CONFLICT(user_id, key) DO UPDATE SET doc = excluded.doc, updated_at = excluded.updated_at`)
        .run(userId, key, json, clock.now());
      return doc;
    },
    all(userId) {
      const out = {};
      for (const r of db.prepare("SELECT key, doc FROM state WHERE user_id = ?").all(userId)) out[r.key] = JSON.parse(r.doc);
      return out;
    },
  };
}

/** Companion reminders (FR-26), kept server-side so they reach every device. */
export function createReminders({ db, clock }) {
  const view = (r) => ({ id: r.id, text: r.text, at: r.at, fired: !!r.fired, createdAt: r.created_at });
  return {
    list(userId) {
      return db.prepare("SELECT * FROM reminders WHERE user_id = ? ORDER BY at ASC").all(userId).map(view);
    },
    create(userId, { text, at }) {
      if (typeof text !== "string" || !text.trim() || text.length > 300) throw E.validation("text", "invalid", "Reminder text is required (max 300 characters)");
      if (!Number.isFinite(at)) throw E.validation("at", "invalid", "Reminder time is required");
      const now = clock.now();
      if (at < now - 60_000 || at > now + 366 * 86_400_000) throw E.validation("at", "range", "Pick a time in the next year");
      const id = newId();
      db.prepare("INSERT INTO reminders (user_id, id, text, at, fired, created_at) VALUES (?, ?, ?, ?, 0, ?)").run(userId, id, text.trim(), at, now);
      return view(db.prepare("SELECT * FROM reminders WHERE user_id = ? AND id = ?").get(userId, id));
    },
    remove(userId, id) {
      const r = db.prepare("DELETE FROM reminders WHERE user_id = ? AND id = ?").run(userId, id);
      if (!Number(r.changes)) throw E.notFound("Reminder not found");
    },
    /** Marks due reminders fired and returns them with their owner. */
    takeDue() {
      const now = clock.now();
      const due = db.prepare("SELECT * FROM reminders WHERE fired = 0 AND at <= ?").all(now);
      const mark = db.prepare("UPDATE reminders SET fired = 1 WHERE user_id = ? AND id = ?");
      for (const r of due) mark.run(r.user_id, r.id);
      return due.map((r) => ({ userId: r.user_id, reminder: { ...view(r), fired: true } }));
    },
  };
}
