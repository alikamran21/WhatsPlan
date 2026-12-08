/* ======================================================================
 * WhatsPlan Chrome extension, version 2.0: the planner popup (FR-25, UR-09).
 *
 * - The extension signs in on its own (POST /api/auth/login with
 *   client: "extension") and keeps the returned token in chrome.storage.local.
 *   Every request sends it as "Authorization: Bearer". It never reads the
 *   website's cookies (credentials: "omit") or anything from website tabs.
 * - Ending the extension's session on the website (Settings › Security) makes
 *   the next request return 401, and the popup goes back to sign-in.
 * - Server data is only ever put on the page with textContent / text nodes.
 * Zero-build vanilla JS; mirrors the endpoints in docs/API.md.
 * ==================================================================== */
"use strict";

// The WhatsPlan origin. For local development see README.md (change this AND
// the host permission in manifest.json; never ship a localhost permission).
const API_BASE = "https://whatsplan.social";
const APP_URL = API_BASE;
const POLL_MS = 30_000;
const LIST_CAP = 8;
const KEYS = { token: "wp_token", email: "wp_email" };
// Left behind by version 1 (it copied the website's session id). Cleared on start.
const LEGACY_KEYS = ["wp_sid", "wp_api_url", "wp_site_url"];

const state = {
  token: null,
  pendingLogin: null, // { email, password } while the authenticator step is shown; memory only
  useRecovery: false,
  pollTimer: null,
  loading: false,
  rendered: false,
};

/* ---------------------------------------------------------------- DOM helpers */
const $ = (id) => document.getElementById(id);

/** Build an element. Strings become text nodes, so server data is never parsed as HTML. */
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "dataset") Object.assign(el.dataset, v);
      else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? "" : String(v));
    }
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined || kid === false || kid === "") continue;
    el.append(kid instanceof Node ? kid : String(kid));
  }
  return el;
}

const SVG_NS = "http://www.w3.org/2000/svg";
const ICONS = {
  check: [["path", { d: "m5 12.5 4.5 4.5L19 7.5" }]],
  video: [["rect", { x: 3, y: 6.5, width: 12.5, height: 11, rx: 2 }], ["path", { d: "m15.5 10.5 5.5-3v9l-5.5-3" }]],
  external: [["path", { d: "M14 4h6v6M20 4l-8.5 8.5M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10" }]],
  link: [["path", { d: "M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" }]],
  alert: [["path", { d: "M12 3.5 21.5 20h-19L12 3.5z" }], ["path", { d: "M12 10v4.5M12 17.2v.3" }]],
  map: [["path", { d: "M12 20.5s6.5-5.8 6.5-11A6.5 6.5 0 0 0 5.5 9.5c0 5.2 6.5 11 6.5 11z" }], ["circle", { cx: 12, cy: 9.5, r: 2.3 }]],
  clock: [["circle", { cx: 12, cy: 12, r: 8.5 }], ["path", { d: "M12 7.5V12l3 2" }]],
  pin: [["path", { d: "M9 3.5h6l-1 5.5 4 3.5v1.5H6v-1.5l4-3.5-1-5.5zM12 14v7" }]],
  user: [["circle", { cx: 12, cy: 8, r: 3.8 }], ["path", { d: "M4.5 20.5c.9-3.8 4-5.8 7.5-5.8s6.6 2 7.5 5.8" }]],
  calendar: [["rect", { x: 3.5, y: 5, width: 17, height: 15.5, rx: 2.5 }], ["path", { d: "M3.5 10h17M8 3v4M16 3v4" }]],
  bell: [["path", { d: "M6 16v-5a6 6 0 0 1 12 0v5l1.8 1.8H4.2L6 16zM10 20.5h4" }]],
  info: [["circle", { cx: 12, cy: 12, r: 9 }], ["path", { d: "M12 11v5.5M12 7.7v.3" }]],
};

function icon(name, cls = "") {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", `ic ${cls}`.trim());
  svg.setAttribute("aria-hidden", "true");
  for (const [tag, attrs] of ICONS[name] || []) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    svg.append(node);
  }
  return svg;
}

const dot = (kind = "") => h("i", { class: kind ? `sd sd-${kind}` : "sd", "aria-hidden": "true" });

function pill(text, { cls = "", icon: ic = null } = {}) {
  return h("span", { class: `pill ${cls}`.trim() }, ic ? icon(ic) : null, text);
}

function announce(msg) {
  const live = $("live");
  live.textContent = "";
  // a tick later, so the same message is announced again
  setTimeout(() => { live.textContent = msg; }, 30);
}

/* ---------------------------------------------------------------- storage */
const storage = {
  get: (keys) => new Promise((resolve) => chrome.storage.local.get(keys, (v) => resolve(v || {}))),
  set: (obj) => new Promise((resolve) => chrome.storage.local.set(obj, () => resolve())),
  remove: (keys) => new Promise((resolve) => chrome.storage.local.remove(keys, () => resolve())),
};

/* ---------------------------------------------------------------- API */
class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function api(path, { method = "GET", body, auth = true } = {}) {
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (auth && state.token) headers.Authorization = `Bearer ${state.token}`;
  let res;
  try {
    res = await fetch(`${API_BASE}/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "omit", // never send the website's cookie: the extension uses its own token
      cache: "no-store",
    });
  } catch {
    throw new ApiError(0, "NETWORK", "Can't reach WhatsPlan right now.");
  }
  let data = null;
  const text = await res.text();
  if (text) {
    try { data = JSON.parse(text); } catch { data = null; }
  }
  if (!res.ok) {
    throw new ApiError(res.status, (data && data.code) || "", (data && data.error) || `HTTP ${res.status}`);
  }
  return data;
}

/** A 401 anywhere means the extension's session is over (ended, expired or revoked). */
function handleAuthError(e) {
  if (e && e.status === 401) {
    signOutLocal("Your extension session has ended. Sign in again to see your planner.");
    return true;
  }
  return false;
}

/* ---------------------------------------------------------------- dates */
const pad = (n) => String(n).padStart(2, "0");
const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** "2026-12-09T17:00" (local, as the classifier writes it), "2026-12-09", or ISO with an offset. */
function parseWhen(s) {
  if (typeof s !== "string" || !s.trim()) return null;
  const v = s.trim();
  if (/T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i.test(v)) {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : { date: d, hasTime: true };
  }
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0);
  return Number.isNaN(d.getTime()) ? null : { date: d, hasTime: !!m[4] };
}

function dayLabel(d, now = new Date()) {
  const diff = Math.round((startOfDay(d) - startOfDay(now)) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}

function relative(d, now = new Date()) {
  const min = Math.round((d - now) / 60_000);
  if (min < -5) return "started";
  if (min <= 1) return "now";
  if (min < 60) return `in ${min} min`;
  const hours = Math.round(min / 60);
  if (hours < 48) return `in ${hours} h`;
  return `in ${Math.round(hours / 24)} days`;
}

/* ---------------------------------------------------------------- shared item parts */
const SERVICES = [
  ["zoom.us", "Zoom"], ["meet.google.com", "Google Meet"], ["teams.microsoft.com", "Teams"],
  ["teams.live.com", "Teams"], ["webex.com", "Webex"], ["whereby.com", "Whereby"],
];
function serviceName(host) {
  const hit = SERVICES.find(([d]) => host === d || host.endsWith(`.${d}`));
  return hit ? hit[1] : "the meeting";
}

/** FR-18: clickable only when the server approved the domain; otherwise plain text with a warning. */
function linkView(item) {
  const raw = typeof item.link === "string" ? item.link.trim() : "";
  if (!raw) return null;
  let url = null;
  try { url = new URL(raw); } catch { url = null; }
  const web = url && (url.protocol === "https:" || url.protocol === "http:");
  if (item.linkApproved === true && web) {
    const host = url.hostname.replace(/^www\./, "");
    return h("a", { class: "mlink", href: url.href, target: "_blank", rel: "noopener noreferrer" },
      icon("video"), `Join on ${serviceName(host)}`, h("span", { class: "mlink-domain" }, host), icon("external", "ic-sm"));
  }
  return h("span", { class: "mlink-unsafe" },
    icon("link"), h("span", { class: "raw" }, raw),
    pill("Not a known meeting service", { cls: "pill-danger", icon: "alert" }));
}

/** SRS 4.4.1 / FR-17: every item shows the chat and sender it came from. */
function receipt(item) {
  const kw = item.source === "keyword";
  return h("span", { class: kw ? "receipt is-kw" : "receipt" },
    h("span", { class: "receipt-txt" },
      h("b", null, item.author || "Unknown sender"), " in ", item.chatName || "a chat"),
    h("span", { class: "receipt-meta" },
      dot(kw ? "idle" : ""), h("span", { class: "sr" }, "Sorted by "), kw ? "keyword match" : "AI"));
}

const incompletePill = () => pill("Incomplete — no time", { cls: "pill-dash", icon: "clock" });

/* ---------------------------------------------------------------- planner rendering */
const arr = (v) => (Array.isArray(v) ? v : []);

function pickNextUp(meetings, tasks, now) {
  const soon = (list, field) => list
    .filter((x) => !x.done)
    .map((x) => ({ x, w: parseWhen(x[field]) }))
    .filter(({ w }) => w && w.hasTime && w.date.getTime() >= now.getTime() - 60 * 60_000)
    .sort((a, b) => a.w.date - b.w.date)[0];
  const m = soon(meetings, "datetime");
  if (m) return { kind: "meeting", item: m.x, when: m.w.date };
  const t = soon(tasks, "due");
  if (t) return { kind: "task", item: t.x, when: t.w.date };
  return null;
}

function renderNextUp(next, counts, now) {
  const tile = $("nextup");
  tile.replaceChildren();
  tile.hidden = false;
  if (!next) {
    tile.append(h("div", { class: "nextup" },
      h("div", { class: "tile-h" }, h("h2", { id: "nextup-h" }, "Next up")),
      h("p", { class: "title" }, "Nothing with a time coming up."),
      h("p", { class: "meta" }, `${counts.tasks} open task${counts.tasks === 1 ? "" : "s"} · ${counts.meetings} meeting${counts.meetings === 1 ? "" : "s"} without a time`)));
    return;
  }
  const { kind, item, when } = next;
  const title = kind === "meeting" ? item.title || "Untitled meeting" : item.description || "Untitled task";
  const head = `${kind === "meeting" ? "Next up" : "Next deadline"} · ${dayLabel(when, now)}`;
  tile.append(
    h("div", { class: "nextup" },
      h("div", { class: "tile-h" }, h("h2", { id: "nextup-h" }, head)),
      h("div", { class: "when" },
        h("span", { class: "fig", "aria-label": `at ${hhmm(when)}` }, hhmm(when)),
        h("span", { class: "label" }, dot("live"), ` ${relative(when, now)}`)),
      h("p", { class: "title" }, title),
      h("div", { class: "facts" },
        kind === "meeting" ? linkView(item) : null,
        kind === "meeting" && item.location ? h("span", { class: "fact" }, icon("map"), item.location) : null,
        kind === "task" && item.assignee ? assigneeFact(item.assignee) : null,
        item.pinned ? pill("Pinned", { icon: "pin" }) : null),
      h("div", null, receipt(item))));
}

function meetingRow(m, now) {
  const w = parseWhen(m.datetime);
  const timed = w && w.hasTime;
  const isToday = w && startOfDay(w.date).getTime() === startOfDay(now).getTime();
  return h("article", { class: m.done ? "pitem is-done" : "pitem" },
    timed
      ? h("span", { class: "t" }, hhmm(w.date))
      : h("span", { class: "t none", "aria-label": "No time" }, "--:--"),
    h("div", { class: "pitem-body" },
      h("p", { class: "pitem-title" }, m.title || "Untitled meeting"),
      h("div", { class: "facts" },
        w && !isToday ? h("span", { class: "fact" }, icon("calendar"), dayLabel(w.date, now)) : null,
        m.location ? h("span", { class: "fact" }, icon("map"), m.location) : null,
        linkView(m),
        m.incomplete || !timed ? incompletePill() : null,
        m.pinned ? pill("Pinned", { icon: "pin" }) : null),
      h("div", null, receipt(m))));
}

function taskRow(t, now) {
  const w = parseWhen(t.due);
  const title = t.description || "Untitled task";
  const row = h("article", { class: t.done ? "pitem is-done" : "pitem" });
  const box = h("input", { type: "checkbox", dataset: { key: `task:${t.id}` } });
  box.checked = !!t.done;
  box.addEventListener("change", () => toggleTask(t, box, row));
  row.append(
    h("label", { class: "check" }, box,
      h("span", { class: "check-box" }, icon("check")),
      h("span", { class: "sr" }, `Mark “${title}” ${t.done ? "not done" : "done"}`)),
    h("div", { class: "pitem-body" },
      h("p", { class: "pitem-title" }, title),
      h("div", { class: "facts" },
        w ? h("span", { class: "fact" }, icon("calendar"), `Due ${dayLabel(w.date, now)}${w.hasTime ? ` ${hhmm(w.date)}` : ""}`) : null,
        t.assignee ? assigneeFact(t.assignee) : null,
        t.priority === "high" ? h("span", { class: "fact prio-high" }, icon("alert", "ic-sm"), "High priority") : null,
        t.incomplete && !t.done ? incompletePill() : null,
        t.pinned ? pill("Pinned", { icon: "pin" }) : null),
      h("div", null, receipt(t))));
  return row;
}

function announcementRow(a) {
  return h("article", { class: "pitem" },
    h("span", { class: "t lead-ic", "aria-hidden": "true" }, icon(a.pinned ? "pin" : "bell")),
    h("div", { class: "pitem-body" },
      h("p", { class: "pitem-title" }, a.text || "Announcement"),
      a.pinned ? h("div", { class: "facts" }, pill("Pinned", { icon: "pin" })) : null,
      h("div", null, receipt(a))));
}

function fillList(id, rows, emptyText) {
  const list = $(id);
  list.replaceChildren();
  if (!rows.length) {
    list.append(h("p", { class: "empty" }, emptyText));
    return;
  }
  for (const r of rows.slice(0, LIST_CAP)) list.append(r);
  if (rows.length > LIST_CAP) list.append(h("p", { class: "more" }, `${rows.length - LIST_CAP} more in the full app`));
}

function renderPlanner({ meetings, tasks, announcements }) {
  const now = new Date();
  // keep keyboard focus on the same control across a refresh
  const focusKey = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.key : null;

  const openTasks = tasks.filter((t) => !t.done);
  const next = pickNextUp(meetings, openTasks, now);
  renderNextUp(next, { tasks: openTasks.length, meetings: meetings.filter((m) => !parseWhen(m.datetime)?.hasTime).length }, now);

  // Meetings: upcoming (soonest first), then without a time, then past (latest first).
  const nextId = next && next.kind === "meeting" ? next.item.id : null;
  const cutoff = now.getTime() - 60 * 60_000;
  const group = (m) => {
    const w = parseWhen(m.datetime);
    if (!w || !w.hasTime) return 1;
    return w.date.getTime() >= cutoff ? 0 : 2;
  };
  const ms = meetings.filter((m) => m.id !== nextId).sort((a, b) => {
    const ga = group(a), gb = group(b);
    if (ga !== gb) return ga - gb;
    const da = parseWhen(a.datetime)?.date?.getTime() || a.createdAt || 0;
    const db = parseWhen(b.datetime)?.date?.getTime() || b.createdAt || 0;
    return ga === 0 ? da - db : db - da;
  });
  const upcoming = meetings.filter((m) => group(m) === 0).length;
  $("meetings-count").textContent = `${upcoming} upcoming`;
  fillList("list-meetings", ms.map((m) => meetingRow(m, now)), nextId ? "No other meetings." : "No meetings yet.");

  // Tasks: open first (earliest due first, undated after), then done.
  const dueKey = (t) => parseWhen(t.due)?.date?.getTime() ?? Infinity;
  const ts = [...openTasks.sort((a, b) => dueKey(a) - dueKey(b)),
    ...tasks.filter((t) => t.done).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))];
  $("tasks-count").textContent = `${openTasks.length} open · ${tasks.length - openTasks.length} done`;
  fillList("list-tasks", ts.map((t) => taskRow(t, now)), "No tasks yet.");

  // Announcements: pinned first, newest first.
  const as = [...announcements].sort((a, b) => (b.pinned - a.pinned) || ((b.createdAt || 0) - (a.createdAt || 0)));
  $("ann-count").textContent = String(announcements.length);
  fillList("list-announcements", as.map(announcementRow), "No announcements yet.");

  state.rendered = true;
  if (focusKey) {
    const again = document.querySelector(`[data-key="${CSS.escape(focusKey)}"]`);
    if (again) again.focus();
  }
}

function setPlannerMsg(text) {
  const box = $("planner-msg");
  if (!text) { box.hidden = true; box.replaceChildren(); return; }
  box.replaceChildren(text);
  box.hidden = false;
}

function errorText(e) {
  if (e && e.code === "NETWORK") {
    return state.rendered
      ? "Can't reach WhatsPlan right now. Showing the last update."
      : "Can't reach WhatsPlan right now. Check your connection, then refresh.";
  }
  return "Couldn't load your planner. Try refreshing in a moment.";
}

async function toggleTask(item, box, row) {
  const done = box.checked;
  row.classList.toggle("is-done", done);
  // Mark busy instead of disabling: a disabled checkbox drops keyboard focus.
  row.setAttribute("aria-busy", "true");
  try {
    const updated = await api(`/tasks/${encodeURIComponent(item.id)}`, { method: "PATCH", body: { done } });
    item.done = !!(updated && updated.done);
    announce(done ? "Task marked done." : "Task marked not done.");
  } catch (e) {
    box.checked = !done;
    row.classList.toggle("is-done", !done);
    if (handleAuthError(e)) return;
    setPlannerMsg(e.code === "NETWORK" ? "Can't reach WhatsPlan right now. The task wasn't changed." : "Couldn't update that task. Try again.");
  } finally {
    row.removeAttribute("aria-busy");
  }
}

/* ---------------------------------------------------------------- loading */
async function loadPlanner({ quiet = false } = {}) {
  if (!state.token) return showSignin();
  if (state.loading) return;
  state.loading = true;
  $("refresh-btn").classList.add("is-busy");
  if (!state.rendered && !quiet) showView("loading");
  try {
    const [meetings, tasks, announcements] = await Promise.all([api("/meetings"), api("/tasks"), api("/announcements")]);
    showView("planner");
    setPlannerMsg(null);
    setPlannerTiles(true);
    renderPlanner({ meetings: arr(meetings), tasks: arr(tasks), announcements: arr(announcements) });
    if (!quiet) announce("Planner updated.");
  } catch (e) {
    if (handleAuthError(e)) return;
    showView("planner");
    if (e.code === "ADMIN_FORBIDDEN") {
      stopPolling();
      setPlannerTiles(false);
      setLinkStatus(null);
      $("refresh-btn").hidden = true;
      setPlannerMsg("Administrator accounts have no planner. Use the admin dashboard on the website.");
      return;
    }
    if (!state.rendered) setPlannerTiles(false);
    setPlannerMsg(errorText(e));
  } finally {
    state.loading = false;
    $("refresh-btn").classList.remove("is-busy");
  }
}

function setPlannerTiles(visible) {
  for (const el of document.querySelectorAll("#view-planner > section")) el.hidden = !visible;
}

const LINK_STATES = {
  linked: ["live", "Linked", "WhatsApp is linked"],
  starting: ["idle", "Linking", "WhatsApp is being linked"],
  waiting_for_scan: ["idle", "Linking", "Waiting for the QR code to be scanned"],
  reconnecting: ["idle", "Reconnecting", "WhatsApp is reconnecting"],
  not_linked: ["idle", "Not linked", "WhatsApp is not linked"],
  disconnected: ["fail", "Disconnected", "WhatsApp is disconnected"],
};

function setLinkStatus(status) {
  const el = $("link-status");
  const s = status && LINK_STATES[status];
  if (!s) { el.hidden = true; el.replaceChildren(); return; }
  el.replaceChildren(dot(s[0]), s[1]);
  el.title = s[2];
  el.hidden = false;
}

/** Asked once per popup open, not on every poll: the server may wake the link up when asked. */
async function loadLinkStatus() {
  try {
    const s = await api("/whatsapp");
    setLinkStatus(s && s.status);
  } catch (e) {
    if (handleAuthError(e)) return;
    setLinkStatus(null);
  }
}

function startPolling() {
  stopPolling();
  state.pollTimer = setInterval(() => {
    if (document.visibilityState === "visible") loadPlanner({ quiet: true });
  }, POLL_MS);
}
function stopPolling() {
  if (state.pollTimer) clearInterval(state.pollTimer);
  state.pollTimer = null;
}

/* ---------------------------------------------------------------- views */
function showView(name) {
  for (const v of ["signin", "planner", "loading"]) $(`view-${v}`).hidden = v !== name;
  const signedIn = name !== "signin";
  $("refresh-btn").hidden = !signedIn;
  $("signout-btn").hidden = !signedIn;
  if (!signedIn) setLinkStatus(null);
}

function showSignin(notice) {
  showView("signin");
  const n = $("signin-notice");
  if (notice) { n.textContent = notice; n.hidden = false; } else { n.hidden = true; n.textContent = ""; }
  showPasswordStep();
  const email = $("email");
  (email.value ? $("password") : email).focus();
}

function showPasswordStep() {
  state.pendingLogin = null;
  state.useRecovery = false;
  $("step-password").hidden = false;
  $("step-code").hidden = true;
  $("totp").value = "";
  $("recovery").value = "";
  $("signin-btn").textContent = "Sign in";
}

function showCodeStep() {
  $("step-password").hidden = true;
  $("step-code").hidden = false;
  setRecoveryMode(false);
  $("signin-btn").textContent = "Confirm";
}

function setRecoveryMode(on) {
  state.useRecovery = on;
  $("field-totp").hidden = on;
  $("field-recovery").hidden = !on;
  $("code-help").textContent = on
    ? "Enter one of the recovery codes you saved when you set up the authenticator. Each code works once."
    : "Enter the 6-digit code from your authenticator app.";
  $("toggle-recovery").textContent = on ? "Use the authenticator app instead" : "Use a recovery code instead";
  (on ? $("recovery") : $("totp")).focus();
}

function showError(msg) {
  const e = $("signin-error");
  e.replaceChildren(icon("alert", "ic-sm"), h("span", null, msg));
  e.hidden = false;
}
function clearError() {
  const e = $("signin-error");
  e.hidden = true;
  e.replaceChildren();
}

/* ---------------------------------------------------------------- sign-in / sign-out */
async function onSubmit(ev) {
  ev.preventDefault();
  clearError();
  $("signin-notice").hidden = true;
  let email, password;
  const body = { client: "extension" };
  if (state.pendingLogin) {
    ({ email, password } = state.pendingLogin);
    if (state.useRecovery) {
      const code = $("recovery").value.trim();
      if (!code) return showError("Enter a recovery code.");
      body.recoveryCode = code;
    } else {
      const code = $("totp").value.replace(/\s+/g, "");
      if (!/^\d{6}$/.test(code)) return showError("Enter the 6-digit code.");
      body.totp = code;
    }
  } else {
    email = $("email").value.trim();
    password = $("password").value;
    if (!email || !password) return showError("Enter your email and password.");
  }
  Object.assign(body, { email, password });

  const btn = $("signin-btn");
  btn.disabled = true;
  try {
    const out = await api("/auth/login", { method: "POST", body, auth: false });
    if (out && out.token) {
      state.token = out.token;
      state.pendingLogin = null;
      $("password").value = "";
      await storage.set({ [KEYS.token]: out.token, [KEYS.email]: email });
      state.rendered = false;
      showView("loading");
      await loadPlanner();
      loadLinkStatus();
      startPolling();
      return;
    }
    if (out && out.totpRequired) {
      state.pendingLogin = { email, password };
      showCodeStep();
      return;
    }
    if (out && out.verificationRequired) {
      showPasswordStep();
      $("password").value = "";
      const n = $("signin-notice");
      n.textContent = "Finish creating your account on the website first: enter the code we just emailed you there, then sign in here.";
      n.hidden = false;
      return;
    }
    showError("Sign-in failed. Try again in a moment.");
  } catch (e) {
    // Never say whether the email exists (SRS 4.4.1).
    if (e.status === 401) {
      showError(state.pendingLogin ? "That code didn't work. Try again, or start over." : "Email or password is incorrect.");
    } else if (e.status === 429) {
      showError("Too many attempts. Wait a few minutes, then try again.");
    } else if (e.code === "NETWORK") {
      showError("Can't reach WhatsPlan right now. Check your connection and try again.");
    } else {
      showError("Sign-in failed. Try again in a moment.");
    }
  } finally {
    btn.disabled = false;
  }
}

async function signOut() {
  if (state.token) {
    try { await api("/auth/logout", { method: "POST" }); } catch { /* the token is dropped either way */ }
  }
  await signOutLocal("You're signed out of the extension.");
}

async function signOutLocal(notice) {
  state.token = null;
  state.rendered = false;
  stopPolling();
  await storage.remove([KEYS.token]);
  for (const id of ["list-meetings", "list-tasks", "list-announcements", "nextup"]) $(id).replaceChildren();
  setPlannerMsg(null);
  showSignin(notice);
}

function openApp() {
  if (typeof chrome !== "undefined" && chrome.tabs && chrome.tabs.create) chrome.tabs.create({ url: APP_URL });
  else window.open(APP_URL, "_blank", "noopener");
}

/* ---------------------------------------------------------------- start */
async function init() {
  $("signin-form").addEventListener("submit", onSubmit);
  $("toggle-recovery").addEventListener("click", () => { clearError(); setRecoveryMode(!state.useRecovery); });
  $("start-over").addEventListener("click", () => { clearError(); showPasswordStep(); $("password").value = ""; $("password").focus(); });
  $("refresh-btn").addEventListener("click", () => loadPlanner());
  $("signout-btn").addEventListener("click", signOut);
  $("open-app").addEventListener("click", openApp);

  await storage.remove(LEGACY_KEYS);
  const saved = await storage.get([KEYS.token, KEYS.email]);
  if (saved[KEYS.email]) $("email").value = saved[KEYS.email];
  if (saved[KEYS.token]) {
    state.token = saved[KEYS.token];
    await loadPlanner();
    if (state.token) {
      loadLinkStatus();
      startPolling();
    }
  } else {
    showSignin();
  }
}

document.addEventListener("DOMContentLoaded", init);
window.addEventListener("unload", stopPolling);

/** "You" = mentioned, or asked in a 1-on-1 chat (server rule). */
function assigneeFact(who) {
  return who === "You"
    ? h("span", { class: "fact fact-you" }, icon("user"), "Assigned to you")
    : h("span", { class: "fact" }, icon("user"), who);
}
