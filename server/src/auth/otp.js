import crypto from "node:crypto";
import { newId, safeEqual } from "../crypto.js";
import { httpError, E } from "../http/errors.js";

/**
 * One-time email codes (NFR-07, PA-02, PA-04):
 * 6 digits from a CSPRNG, stored only as a salted scrypt hash, valid 10 minutes,
 * cancelled after 5 wrong entries, at most 5 requests per account per hour.
 */
const hashCode = (code, salt) => crypto.scryptSync(String(code), salt, 32, { N: 16384, r: 8, p: 1 }).toString("hex");

export function createOtpService({ db, clock, config }) {
  const { ttlMs, maxAttempts, maxPerHour } = config.otp;

  return {
    /** Throws 429 RATE_LIMITED past the hourly limit. Returns the plain code (to email). */
    issue(userId, purpose) {
      const now = clock.now();
      const recent = db.prepare("SELECT COUNT(*) AS n FROM otp_requests WHERE user_id = ? AND at > ?").get(userId, now - 3_600_000).n;
      if (recent >= maxPerHour) throw E.rateLimited("Too many codes requested — try again in an hour");
      const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
      const salt = crypto.randomBytes(16).toString("hex");
      db.prepare("DELETE FROM otps WHERE user_id = ? AND purpose = ?").run(userId, purpose);
      db.prepare("INSERT INTO otps (id, user_id, purpose, code_hash, salt, attempts, expires_at, created_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)")
        .run(newId(), userId, purpose, hashCode(code, salt), salt, now + ttlMs, now);
      db.prepare("INSERT INTO otp_requests (user_id, at) VALUES (?, ?)").run(userId, now);
      return code;
    },

    /** Resolves true or throws INVALID_CODE / CODE_EXPIRED / TOO_MANY_ATTEMPTS. */
    verify(userId, purpose, codeRaw) {
      const code = String(codeRaw ?? "").trim();
      const rec = db.prepare("SELECT * FROM otps WHERE user_id = ? AND purpose = ?").get(userId, purpose);
      if (!rec || !/^\d{6}$/.test(code)) {
        if (rec) this._fail(rec);
        throw httpError(400, "INVALID_CODE", "That code is not correct");
      }
      if (clock.now() > rec.expires_at) {
        db.prepare("DELETE FROM otps WHERE id = ?").run(rec.id);
        throw httpError(400, "CODE_EXPIRED", "That code has expired — request a new one");
      }
      if (!safeEqual(hashCode(code, rec.salt), rec.code_hash)) {
        this._fail(rec);
        throw httpError(400, "INVALID_CODE", "That code is not correct");
      }
      db.prepare("DELETE FROM otps WHERE id = ?").run(rec.id);
      return true;
    },

    _fail(rec) {
      const attempts = rec.attempts + 1;
      if (attempts >= maxAttempts) {
        db.prepare("DELETE FROM otps WHERE id = ?").run(rec.id);
        throw httpError(429, "TOO_MANY_ATTEMPTS", "Too many wrong codes — request a new one");
      }
      db.prepare("UPDATE otps SET attempts = ? WHERE id = ?").run(attempts, rec.id);
    },
  };
}
