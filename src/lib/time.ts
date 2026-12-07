/* Time formatting in the user's local time. Classifier dates are ISO strings
 * ("YYYY-MM-DDTHH:MM", "YYYY-MM-DD") or "" (unknown). */

const pad = (n: number) => String(n).padStart(2, "0");
export const DAY_MS = 86_400_000;

/** Parse a classifier date. Returns null for "" or anything unparseable. */
export function parseWhen(s: string | null | undefined): { date: Date; hasTime: boolean } | null {
  if (!s) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(s);
  if (m) {
    const hasTime = m[4] !== undefined;
    const d = new Date(+m[1], +m[2] - 1, +m[3], hasTime ? +m[4] : 0, hasTime ? +m[5] : 0);
    // a trailing Z / offset means an absolute instant
    if (/[zZ]|[+-]\d{2}:\d{2}$/.test(s)) {
      const abs = new Date(s);
      if (!isNaN(abs.getTime())) return { date: abs, hasTime };
    }
    return isNaN(d.getTime()) ? null : { date: d, hasTime };
  }
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : { date: d, hasTime: true };
}

export const hhmm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
export const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();
export const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const isoDay = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const isoLocal = (d: Date) => `${isoDay(d)}T${hhmm(d)}`;

const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const weekday = (d: Date) => WD[d.getDay()];
export const month = (d: Date) => MO[d.getMonth()];

/** "Today 16:00", "Tomorrow", "Thu 11 Dec", "Fri 12 Dec 23:59". */
export function fmtWhen(s: string, now = new Date()): string {
  const p = parseWhen(s);
  if (!p) return s || "";
  const { date, hasTime } = p;
  const t = hasTime ? ` ${hhmm(date)}` : "";
  if (sameDay(date, now)) return `Today${t}`;
  if (sameDay(date, new Date(now.getTime() + DAY_MS))) return `Tomorrow${t}`;
  const y = date.getFullYear() !== now.getFullYear() ? ` ${date.getFullYear()}` : "";
  return `${weekday(date)} ${date.getDate()} ${month(date)}${y}${t}`;
}

/** Relative "in 3 h", "in 25 min", "now", "2 h ago". */
export function fmtRelative(target: Date, now = new Date()): string {
  const diff = target.getTime() - now.getTime();
  const abs = Math.abs(diff);
  const min = Math.round(abs / 60_000);
  let s: string;
  if (min < 1) return "now";
  if (min < 60) s = `${min} min`;
  else if (min < 48 * 60) s = `${Math.round(min / 60)} h`;
  else s = `${Math.round(min / 1440)} days`;
  return diff > 0 ? `in ${s}` : `${s} ago`;
}

/** Timestamps (epoch ms) for lists: "09:41", "Yesterday", "Mon", "2 Dec". */
export function fmtStamp(ms: number, now = new Date()): string {
  if (!ms) return "";
  const d = new Date(ms);
  if (sameDay(d, now)) return hhmm(d);
  if (sameDay(d, new Date(now.getTime() - DAY_MS))) return "Yesterday";
  if (now.getTime() - ms < 6 * DAY_MS) return weekday(d);
  return `${d.getDate()} ${month(d)}`;
}

/** "today 08:41", "yesterday 20:58", "Sat 22:10", "2 Dec 18:20". */
export function fmtEvent(ms: number, now = new Date()): string {
  const d = new Date(ms);
  if (sameDay(d, now)) return `today ${hhmm(d)}`;
  if (sameDay(d, new Date(now.getTime() - DAY_MS))) return `yesterday ${hhmm(d)}`;
  if (now.getTime() - ms < 6 * DAY_MS) return `${weekday(d)} ${hhmm(d)}`;
  return `${d.getDate()} ${month(d)} ${hhmm(d)}`;
}

export function fmtDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getDate()} ${month(d)} ${d.getFullYear()}`;
}
