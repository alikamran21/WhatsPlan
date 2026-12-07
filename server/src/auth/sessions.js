import { newId, randomToken, sha256 } from "../crypto.js";

/**
 * Server-side sessions (FR-03, FR-04, replacing the prototype's browser-made
 * id — PA-01). The token is 32 random bytes; only its SHA-256 is stored.
 * A session ends after 24 h idle, 14 days after sign-in, or on sign-out.
 */
export function createSessionStore({ db, clock, config }) {
  const { idleMs, absoluteMs } = config.session;

  const valid = (s, now) =>
    s && !s.ended_at && now - s.last_seen_at <= idleMs && now - s.created_at <= absoluteMs;

  const view = (s, currentId) => ({
    id: s.id, kind: s.kind, ip: s.ip || "", userAgent: s.user_agent || "",
    createdAt: s.created_at, lastSeenAt: s.last_seen_at, current: s.id === currentId,
  });

  return {
    create(userId, { kind = "web", ip = null, userAgent = null, mfa = false } = {}) {
      const token = randomToken(32);
      const now = clock.now();
      const id = newId();
      db.prepare(`INSERT INTO sessions (id, user_id, token_hash, kind, ip, user_agent, mfa, created_at, last_seen_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, userId, sha256(token), kind, String(ip ?? "").slice(0, 64), String(userAgent ?? "").slice(0, 300), mfa ? 1 : 0, now, now);
      return { token, id };
    },

    /** Token → live session row (and touches last_seen), or null. */
    resolve(token, { touch = true } = {}) {
      if (!token || typeof token !== "string" || token.length > 200) return null;
      const s = db.prepare("SELECT * FROM sessions WHERE token_hash = ?").get(sha256(token));
      const now = clock.now();
      if (!valid(s, now)) return null;
      if (touch && now - s.last_seen_at > 1000) {
        db.prepare("UPDATE sessions SET last_seen_at = ? WHERE id = ?").run(now, s.id);
        s.last_seen_at = now;
      }
      return { ...s };
    },

    /** Re-check a known session id without touching it (socket sweeps). */
    isLive(id) {
      return valid(db.prepare("SELECT * FROM sessions WHERE id = ?").get(id), clock.now());
    },

    list(userId, currentId) {
      const now = clock.now();
      return db.prepare("SELECT * FROM sessions WHERE user_id = ? AND ended_at IS NULL ORDER BY last_seen_at DESC")
        .all(userId).filter((s) => valid(s, now)).map((s) => view(s, currentId));
    },

    /** End one of the user's sessions; false when it is not theirs / not live. */
    end(userId, id) {
      const r = db.prepare("UPDATE sessions SET ended_at = ? WHERE id = ? AND user_id = ? AND ended_at IS NULL").run(clock.now(), id, userId);
      return Number(r.changes) > 0;
    },

    /** End all of the user's sessions except `keepId`; returns the ended ids. */
    endAll(userId, keepId = null) {
      const ids = db.prepare("SELECT id FROM sessions WHERE user_id = ? AND ended_at IS NULL AND id IS NOT ?").all(userId, keepId).map((r) => r.id);
      const now = clock.now();
      const stmt = db.prepare("UPDATE sessions SET ended_at = ? WHERE id = ?");
      for (const id of ids) stmt.run(now, id);
      return ids;
    },

    setStepUp(id, until) { db.prepare("UPDATE sessions SET step_up_until = ? WHERE id = ?").run(until, id); },
    setMfa(id) { db.prepare("UPDATE sessions SET mfa = 1 WHERE id = ?").run(id); },
    stepUpActive(s) { return !!s?.step_up_until && clock.now() < s.step_up_until; },

    /** Housekeeping: drop rows that can no longer be used. */
    cleanup() {
      const now = clock.now();
      return Number(db.prepare("DELETE FROM sessions WHERE ended_at IS NOT NULL OR last_seen_at < ? OR created_at < ?")
        .run(now - idleMs, now - absoluteMs).changes);
    },
  };
}
