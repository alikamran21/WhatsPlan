import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/**
 * Scheduled work:
 * - hourly: delete message text older than the retention window (FR-21)
 * - daily: audit entries older than 180 days (NFR-13), dead sessions/codes,
 *   and an encrypted database backup without message text (NFR-17)
 * - every 15 s: fire due companion reminders (FR-26)
 * - every 5 min: shut down idle WhatsApp browsers (no unlink)
 */
export function createJobs({ db, config, clock, audit, sessions, cipher, reminders, emitter, manager }) {
  const timers = [];

  function purgeMessages() {
    const cutoff = clock.now() - config.retentionHours * HOUR;
    const perUser = db.prepare("SELECT user_id, COUNT(*) AS n FROM messages WHERE received_at < ? GROUP BY user_id").all(cutoff);
    const n = Number(db.prepare("DELETE FROM messages WHERE received_at < ?").run(cutoff).changes);
    db.prepare("UPDATE chats SET last_message_enc = NULL, last_message_at = NULL WHERE last_message_at < ?").run(cutoff);
    for (const r of perUser) emitter?.toUser(r.user_id, "purged", { count: r.n });
    if (n) console.log(`[retention] deleted ${n} message(s) older than ${config.retentionHours} h (planner items kept)`);
    return n;
  }

  function daily() {
    const now = clock.now();
    const audits = audit.purgeOlderThan(now - config.auditRetentionDays * DAY);
    sessions.cleanup();
    db.prepare("DELETE FROM otps WHERE expires_at < ?").run(now);
    db.prepare("DELETE FROM otp_requests WHERE at < ?").run(now - HOUR);
    db.prepare("DELETE FROM wa_sends WHERE at < ?").run(now - HOUR);
    db.prepare("DELETE FROM totp_failures WHERE at < ?").run(now - HOUR);
    return { audits };
  }

  /** NFR-17: encrypted daily backup that holds no message text; keep 7 days. */
  function backup() {
    const dir = path.join(config.dataDir, "backups");
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const now = clock.now();
    const tmp = path.join(dir, `.tmp-${now}.db`);
    try {
      db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
      const copy = new DatabaseSync(tmp);
      copy.exec("PRAGMA secure_delete = ON; DELETE FROM messages; UPDATE chats SET last_message_enc = NULL, last_message_at = NULL; VACUUM;");
      copy.close();
      const out = path.join(dir, `whatsplan-${now}.db.enc`);
      fs.writeFileSync(out, cipher.encryptBuffer(fs.readFileSync(tmp)), { mode: 0o600 });
      for (const f of fs.readdirSync(dir)) {
        const m = f.match(/^whatsplan-(\d+)\.db\.enc$/);
        if (m && now - Number(m[1]) > config.backupRetentionDays * DAY) fs.rmSync(path.join(dir, f), { force: true });
      }
      return out;
    } finally {
      for (const f of [tmp, `${tmp}-wal`, `${tmp}-shm`, `${tmp}-journal`]) fs.rmSync(f, { force: true });
    }
  }

  function fireReminders() {
    for (const { userId, reminder } of reminders.takeDue()) emitter?.toUser(userId, "reminder", reminder);
  }

  const safe = (name, fn) => () => { try { fn(); } catch (e) { console.warn(`[jobs] ${name} failed:`, e.message); } };
  const every = (ms, fn) => { const t = setInterval(fn, ms); t.unref?.(); timers.push(t); };

  return {
    purgeMessages, daily, backup, fireReminders,
    start() {
      const runDaily = safe("daily", () => { daily(); if (config.backups) backup(); });
      safe("retention", purgeMessages)();
      runDaily();
      every(HOUR, safe("retention", purgeMessages));
      every(DAY, runDaily);
      every(15_000, safe("reminders", fireReminders));
      every(5 * 60_000, safe("wa-idle", () => manager.evictIdle((id) => emitter.isUserConnected(id))));
      console.log(`[retention] message text is deleted ${config.retentionHours} h after it arrives (hourly sweep)`);
    },
    stop() { for (const t of timers) clearInterval(t); timers.length = 0; },
  };
}
