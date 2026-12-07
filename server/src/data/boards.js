import { randomToken, sha256 } from "../crypto.js";
import { E } from "../http/errors.js";

export const BOARD_TYPES = ["kanban", "table", "roadmap", "calendar", "checklist", "notes"];
const LAYOUT_KEYS = ["columns", "rows", "lanes", "events", "items", "notes"];
// Accepted and ignored on PUT (server-owned or echoed back by clients).
const IGNORED_KEYS = ["id", "updatedAt", "share"];
const MAX_BYTES = 256 * 1024;

/** Boards (FR-19) and read-only share links (FR-20). */
export function createBoards({ db, clock, publicUrl }) {
  const view = (r, { withShare = true } = {}) => {
    const data = JSON.parse(r.data);
    const out = { id: r.id, name: r.name, type: r.type, createdAt: r.created_at, updatedAt: r.updated_at, ...data };
    if (withShare) out.share = { active: !!r.share_token_hash, createdAt: r.share_created_at ?? null };
    return out;
  };
  const get = (userId, id) => db.prepare("SELECT * FROM boards WHERE user_id = ? AND id = ?").get(userId, id);

  return {
    list(userId) {
      return db.prepare("SELECT * FROM boards WHERE user_id = ? ORDER BY created_at DESC").all(userId).map((r) => view(r));
    },

    put(userId, id, body) {
      if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw E.validation("id", "invalid", "Invalid board id");
      const data = {};
      for (const [k, v] of Object.entries(body || {})) {
        if (IGNORED_KEYS.includes(k) || k === "name" || k === "type" || k === "createdAt") continue;
        if (!LAYOUT_KEYS.includes(k)) throw E.unknownField(k);
        if (!Array.isArray(v)) throw E.validation(k, "type", `${k} must be a list`);
        data[k] = v;
      }
      const name = body?.name;
      if (typeof name !== "string" || !name.trim() || name.length > 120) throw E.validation("name", "invalid", "Give the board a name (max 120 characters)");
      if (!BOARD_TYPES.includes(body?.type)) throw E.validation("type", "invalid", "Unknown board type");
      const json = JSON.stringify(data);
      if (Buffer.byteLength(json) > MAX_BYTES) throw E.validation("board", "too_large", "This board is too large (max 256 KB)");
      const now = clock.now();
      const createdAt = Number.isFinite(body.createdAt) ? body.createdAt : now;
      db.prepare(`INSERT INTO boards (user_id, id, name, type, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
                  ON CONFLICT(user_id, id) DO UPDATE SET name = excluded.name, type = excluded.type, data = excluded.data, updated_at = excluded.updated_at`)
        .run(userId, id, name.trim(), body.type, json, createdAt, now);
      return view(get(userId, id));
    },

    remove(userId, id) {
      const r = db.prepare("DELETE FROM boards WHERE user_id = ? AND id = ?").run(userId, id);
      if (!Number(r.changes)) throw E.notFound("Board not found");
    },

    /** New ≥128-bit token; replaces any previous link. Only its hash is stored. */
    share(userId, id) {
      if (!get(userId, id)) throw E.notFound("Board not found");
      const token = randomToken(24); // 192 bits
      const now = clock.now();
      db.prepare("UPDATE boards SET share_token_hash = ?, share_created_at = ? WHERE user_id = ? AND id = ?").run(sha256(token), now, userId, id);
      return { token, url: `${publicUrl()}/b/${token}`, createdAt: now };
    },

    unshare(userId, id) {
      if (!get(userId, id)) throw E.notFound("Board not found");
      db.prepare("UPDATE boards SET share_token_hash = NULL, share_created_at = NULL WHERE user_id = ? AND id = ?").run(userId, id);
    },

    /** Public read by token: board content only, never source messages (FR-20). */
    publicGet(token) {
      if (typeof token !== "string" || token.length < 20 || token.length > 100) return null;
      const r = db.prepare("SELECT * FROM boards WHERE share_token_hash = ?").get(sha256(token));
      return r ? view(r, { withShare: false }) : null;
    },
  };
}
