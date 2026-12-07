import { newId } from "./crypto.js";

/** FR-24 event types (docs/API.md). Anything else is a programming error. */
export const AUDIT_TYPES = new Set([
  "account_created", "signin_success", "signin_failure", "account_locked",
  "signout", "session_ended", "code_requested", "stepup_passed",
  "privacy_accepted", "whatsapp_linked", "whatsapp_unlinked", "read_only_changed",
  "ai_reading_on", "ai_reading_off", "totp_enabled", "totp_disabled",
  "recovery_code_used", "board_shared", "board_unshared", "data_exported",
  "account_deleted", "admin_access_denied", "meeting_domains_changed",
]);

const clip = (s, n) => (s === null || s === undefined ? null : String(s).slice(0, n));

/**
 * Append-only audit log (FR-24, NFR-13). There is deliberately no update
 * function, an SQLite trigger blocks UPDATE, and rows are only deleted by the
 * 180-day retention job and by account erasure (FR-23).
 * Entries never hold message text, codes, passwords or email addresses.
 */
export function createAudit(db, clock) {
  const insert = db.prepare(
    "INSERT INTO audit_events (id, account_id, type, at, ip, user_agent, detail) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );

  const view = (r) => ({
    id: r.id, type: r.type, at: r.at, ip: r.ip || "", userAgent: r.user_agent || "", detail: r.detail ?? null,
  });

  return {
    /** ctx: an express req (ip + user agent are read from it) or { ip, userAgent }. */
    log(accountId, type, ctx = null, detail = null) {
      if (!AUDIT_TYPES.has(type)) throw new Error(`unknown audit event type: ${type}`);
      const ip = ctx ? (ctx.ip ?? null) : null;
      const ua = ctx ? (ctx.userAgent ?? ctx.get?.("user-agent") ?? null) : null;
      insert.run(newId(), String(accountId), type, clock.now(), clip(ip, 64), clip(ua, 300), clip(detail, 200));
    },

    listForAccount(accountId, { limit = 100, before } = {}) {
      const lim = Math.min(Math.max(Number(limit) || 100, 1), 500);
      const rows = before
        ? db.prepare("SELECT * FROM audit_events WHERE account_id = ? AND at < ? ORDER BY at DESC, rowid DESC LIMIT ?").all(accountId, Number(before), lim)
        : db.prepare("SELECT * FROM audit_events WHERE account_id = ? ORDER BY at DESC, rowid DESC LIMIT ?").all(accountId, lim);
      return rows.map(view);
    },

    /** Admin view: identified by account id only, never by email (UC-09). */
    listAll({ type, since, limit = 200 } = {}) {
      const where = [];
      const args = [];
      if (type) { where.push("type = ?"); args.push(String(type)); }
      if (since) { where.push("at >= ?"); args.push(Number(since)); }
      const lim = Math.min(Math.max(Number(limit) || 200, 1), 1000);
      const sql = `SELECT * FROM audit_events ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY at DESC, rowid DESC LIMIT ?`;
      return db.prepare(sql).all(...args, lim).map((r) => ({ accountId: r.account_id, ...view(r) }));
    },

    /** NFR-13 retention job. */
    purgeOlderThan(cutoffMs) {
      return Number(db.prepare("DELETE FROM audit_events WHERE at < ?").run(cutoffMs).changes);
    },

    /** FR-23 erasure: remove the account's entries (the caller then logs account_deleted). */
    eraseAccount(accountId) {
      db.prepare("DELETE FROM audit_events WHERE account_id = ?").run(String(accountId));
    },
  };
}
