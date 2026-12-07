/**
 * Keyword classifier (FR-14): rule-based fallback used whenever the AI service
 * is not configured, fails, is slow or replies outside the schema. Also
 * resolves simple dates/times against the message timestamp (FR-13).
 * Times are returned as local wall-clock ISO strings without a zone
 * ("2026-12-09T17:00"), which browsers read as the viewer's local time.
 */

const URL_RE = /\bhttps?:\/\/[^\s<>"']+/i;
const MEETING_WORDS = ["meeting", "let's meet", "lets meet", " meet ", "meet at", "meet up", "call", "standup", "stand-up", "sync", "zoom", "huddle", "catch up", "catch-up", "appointment", "session", "conference", "interview", "get together", "demo", "presentation", "webinar", "viva", "class at", "lecture"];
const TASK_WORDS = ["please", "pls", "can you", "could you", "would you", "todo", "to-do", "task", "send", "finish", "complete", "submit", "fix", "review", "deadline", "assign", "bring", "order", "prepare", "deliver", "share", "update", "remind", "upload", "pay", "book", "collect", "return", "arrange", "need you to", "required", "due ", "make sure", "assignment", "quiz"];
const ANNOUNCE_WORDS = ["announce", "announcement", "reminder", "fyi", "heads up", "heads-up", "note that", "please note", "important", "everyone", "all staff", "closed", "holiday", "released", "launch", "update:", "notice", "attention", "psa", "cancelled", "canceled", "postponed"];
const HIGH_WORDS = ["urgent", "asap", "immediately", "critical", "right now", "high priority", "emergency"];
const IMPERATIVE_RE = /^(please\s+|kindly\s+|pls\s+)?(bring|send|get|make|prepare|finish|complete|submit|fix|review|do|call|email|share|upload|pay|book|order|arrange|remind|update|deliver|collect|return|attend|join|create|check|read|sign|approve|confirm|schedule)\b/i;
const DIRECTIVE_RE = /\b(i order you|you (must|need to|have to|should|are required to)|make sure (to|you)|don'?t forget|be sure to|ensure (you|that)|needs? to be)\b/i;

const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
// Full weekday names, plus unambiguous short forms ("sat"/"sun" are real words).
const DAY_RE = /\b(today|tonight|tomorrow|tmrw|tmr|(next\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tues?|wed|thur?s?|fri))\b/i;
const TIME_12_RE = /\b(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)(?![a-z])/i;
const TIME_24_RE = /\b([01]?\d|2[0-3]):([0-5]\d)\b/;
const NOON_RE = /\b(noon|midnight)\b/i;

const pad = (n) => String(n).padStart(2, "0");
const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** → { date: "YYYY-MM-DD" | null, time: "HH:MM" | null } */
export function resolveWhen(text, baseMs) {
  const base = new Date(baseMs);
  let date = null;
  let time = null;

  const t12 = String(text).match(TIME_12_RE);
  const t24 = String(text).match(TIME_24_RE);
  const tn = String(text).match(NOON_RE);
  if (t12) {
    let h = Number(t12[1]) % 12;
    if (/p/i.test(t12[3])) h += 12;
    const m = Number(t12[2] || 0);
    if (Number(t12[1]) <= 12 && m < 60) time = `${pad(h)}:${pad(m)}`;
  } else if (t24) {
    time = `${pad(Number(t24[1]))}:${t24[2]}`;
  } else if (tn) {
    time = tn[1].toLowerCase() === "noon" ? "12:00" : "00:00";
  }

  const dm = String(text).match(DAY_RE);
  if (dm) {
    const word = dm[1].toLowerCase();
    const d = new Date(base);
    if (word === "today" || word === "tonight") {
      /* same day */
    } else if (/^(tomorrow|tmrw|tmr)$/.test(word)) {
      d.setDate(d.getDate() + 1);
    } else {
      const target = WEEKDAYS.indexOf(dm[3].toLowerCase().slice(0, 3));
      let delta = (target - d.getDay() + 7) % 7;
      if (dm[2] && delta === 0) delta = 7; // "next friday" said on a friday
      d.setDate(d.getDate() + delta);
    }
    date = localDate(d);
  } else if (time) {
    date = localDate(base);
  }
  return { date, time };
}

const whenIso = ({ date, time }) => (date && time ? `${date}T${time}` : date || "");

export function keywordClassify(msg) {
  const body = String(msg.body || "").trim();
  const t = ` ${body.toLowerCase()} `;
  const link = ((body.match(URL_RE) || [])[0] || "").replace(/[).,;!?]+$/, "");
  const when = resolveWhen(body, msg.timestamp || Date.now());
  const has = (words) => words.some((w) => t.includes(w));
  const imperative = IMPERATIVE_RE.test(body) || DIRECTIVE_RE.test(t);

  let category = "chatter";
  if ((link && /zoom|meet\.google|teams\.|webex|whereby/i.test(link)) || has(MEETING_WORDS)) category = "meeting";
  else if (has(TASK_WORDS) || imperative) category = "task";
  else if (has(ANNOUNCE_WORDS)) category = "announcement";
  else if (when.time || when.date) category = "task"; // "bring the files tomorrow 10am"

  const priority = has(HIGH_WORDS) ? "high" : "medium";
  const firstLine = body.split("\n")[0].slice(0, 120);
  const out = {
    category, confidence: 0.6, title: "", datetime: "", link: "", location: "",
    assignee: "", due: "", priority, summary: "", incomplete: false,
  };
  if (category === "meeting") {
    return { ...out, confidence: link ? 0.8 : 0.6, title: firstLine, summary: firstLine, link,
      datetime: whenIso(when), incomplete: !when.time };
  }
  if (category === "task") {
    return { ...out, confidence: has(TASK_WORDS) || imperative ? 0.6 : 0.45, title: firstLine, summary: firstLine,
      assignee: (body.match(/@(\w+)/) || [])[1] || "", due: whenIso(when), link, incomplete: !when.time && !when.date };
  }
  if (category === "announcement") return { ...out, summary: firstLine, link };
  return out;
}
