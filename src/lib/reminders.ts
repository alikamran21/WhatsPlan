/* Companion reminders (FR-26). The server stores them; the client turns a
 * spoken time into an epoch `at` in the user's local time. */

/** "HH:MM" (24 h, next occurrence), "+30m", "+2h", "+1d" → epoch ms, or null. */
export function whenToAt(when: string, now = new Date()): number | null {
  const s = String(when || "").trim();
  const rel = /^\+(\d+)\s*(m|min|mins|minutes?|h|hrs?|hours?|d|days?)$/i.exec(s);
  if (rel) {
    const n = Number(rel[1]);
    const unit = rel[2][0].toLowerCase();
    const ms = unit === "m" ? 60_000 : unit === "h" ? 3_600_000 : 86_400_000;
    return n > 0 ? now.getTime() + n * ms : null;
  }
  const abs = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (abs) {
    const h = Number(abs[1]);
    const m = Number(abs[2]);
    if (h > 23 || m > 59) return null;
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m);
    if (d.getTime() <= now.getTime()) d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  return null;
}

/**
 * Local parse of "remind me to X at 5pm / at 17:00 / in 30 minutes / in 2 hours"
 * (UC-10 2a: works without the AI service). Returns null when not a reminder.
 */
export function parseReminder(text: string, now = new Date()): { text: string; at: number } | null {
  const t = text.trim();
  if (!/\bremind me\b/i.test(t)) return null;
  const body = t.replace(/^.*?\bremind me\b\s*(to|about)?\s*/i, "");

  const inRel = /^(.*?)\s+in\s+(\d+)\s*(minutes?|mins?|m|hours?|hrs?|h)\b/i.exec(body);
  if (inRel) {
    const unit = inRel[3][0].toLowerCase() === "h" ? "h" : "m";
    const at = whenToAt(`+${inRel[2]}${unit}`, now);
    if (at) return { text: clean(inRel[1]), at };
  }
  const relFirst = /^in\s+(\d+)\s*(minutes?|mins?|m|hours?|hrs?|h)\b\s*(?:to\s+)?(.*)$/i.exec(body);
  if (relFirst) {
    const unit = relFirst[2][0].toLowerCase() === "h" ? "h" : "m";
    const at = whenToAt(`+${relFirst[1]}${unit}`, now);
    if (at) return { text: clean(relFirst[3]), at };
  }
  const atTime =
    /^(.*?)\s+at\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?\s*(tomorrow)?\s*$/i.exec(body);
  if (atTime) {
    let h = Number(atTime[2]);
    const m = Number(atTime[3] || 0);
    const ap = (atTime[4] || "").toLowerCase().replace(/\./g, "");
    if (ap === "pm" && h < 12) h += 12;
    if (ap === "am" && h === 12) h = 0;
    if (h > 23 || m > 59) return null;
    let at = whenToAt(`${h}:${String(m).padStart(2, "0")}`, now);
    if (at && atTime[5]) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, h, m);
      at = d.getTime();
    }
    if (at) return { text: clean(atTime[1]), at };
  }
  return null;
}

const clean = (s: string) => s.replace(/[.!?]+$/, "").trim() || "your reminder";
