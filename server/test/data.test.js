import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { clock } from "../src/clock.js";
import { codeAt } from "../src/auth/totp.js";
import { startTestServer, agent, signUp, stepUp, linkWhatsApp, connectSocket, waitFor, msg, PASSWORD } from "./helpers.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
let t;
let n = 0;
const email = (tag) => `${tag}-${++n}@example.com`;
const CHAT = "group-1@g.us";
const enc = encodeURIComponent(CHAT);
const ADMIN = "ops-admin@example.com";

before(async () => {
  clock.set(Date.parse("2026-12-08T10:00:00Z"));
  t = await startTestServer({ overrides: { adminEmails: [ADMIN] } });
});
after(async () => { await t.close(); clock.reset(); });
beforeEach(() => clock.advance(2 * HOUR));

const kanban = (name = "Sprint") => ({ name, type: "kanban", createdAt: clock.now(), columns: [{ id: "c1", name: "To do", cards: [{ id: "k1", title: "Book the hall" }] }] });
const allAudit = (accountId) => t.srv.db.prepare("SELECT * FROM audit_events WHERE account_id = ?").all(accountId);

async function adminSession() {
  const existing = t.srv.db.prepare("SELECT id FROM users WHERE email = ?").get(ADMIN);
  const a = agent(t.base);
  if (!existing) {
    const u = await signUp(t, ADMIN);
    const s = (await u.a.post("/api/totp/setup")).body;
    await u.a.post("/api/totp/enable", { code: codeAt(s.secret, Math.floor(clock.now() / 30_000)) });
    adminSession.secret = s.secret;
    return u;
  }
  clock.advance(30_000);
  await a.post("/api/auth/login", { email: ADMIN, password: PASSWORD, totp: codeAt(adminSession.secret, Math.floor(clock.now() / 30_000)) });
  return { a, user: { id: existing.id }, email: ADMIN };
}

test("FR-19: all six board types can be created, renamed, edited and deleted; changes reach a second device", async () => {
  const u = await signUp(t, email("boards"));
  const second = agent(t.base);
  await second.post("/api/auth/login", { email: u.email, password: PASSWORD });
  const layouts = { kanban: { columns: [] }, table: { columns: ["Title"], rows: [] }, roadmap: { lanes: [] }, calendar: { events: [] }, checklist: { items: [] }, notes: { notes: [] } };
  for (const [type, data] of Object.entries(layouts)) {
    const r = await u.a.put(`/api/boards/b-${type}`, { name: `My ${type}`, type, ...data });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.type, type);
    assert.deepEqual(r.body.share, { active: false, createdAt: null });
  }
  const renamed = await u.a.put("/api/boards/b-kanban", { ...kanban("Renamed"), id: "b-kanban", share: { active: false }, updatedAt: 1 });
  assert.equal(renamed.body.name, "Renamed");
  assert.equal(renamed.body.columns[0].cards[0].title, "Book the hall");
  assert.equal((await second.get("/api/boards")).body.length, 6);
  assert.equal((await u.a.del("/api/boards/b-notes")).status, 200);
  assert.equal((await second.get("/api/boards")).body.length, 5);
  assert.equal((await u.a.put("/api/boards/b-x", { ...kanban(), owner: "someone" })).body.code, "UNKNOWN_FIELD");
  assert.equal((await u.a.put("/api/boards/b-x", { ...kanban(), type: "gantt" })).status, 400);
  const huge = await u.a.put("/api/boards/b-x", { ...kanban(), notes: ["x".repeat(270 * 1024)] });
  assert.ok([400, 413].includes(huge.status));
});

test("FR-20: read-only share link — public view, writes refused, revocation → 404, ≥128-bit token", async () => {
  const u = await signUp(t, email("share"));
  await u.a.put("/api/boards/plan", kanban("Event plan"));
  const s = await u.a.post("/api/boards/plan/share");
  assert.equal(s.status, 200);
  assert.ok(Buffer.from(s.body.token, "base64url").length * 8 >= 128);
  assert.equal(s.body.url, `${t.config.publicAppUrl}/b/${s.body.token}`);
  const guest = agent(t.base);
  const view = await guest.get(`/api/public/boards/${s.body.token}`);
  assert.equal(view.status, 200);
  assert.equal(view.body.name, "Event plan");
  assert.ok(!("share" in view.body));
  for (const m of ["post", "put", "patch", "del"]) {
    assert.equal((await guest[m](`/api/public/boards/${s.body.token}`, m === "del" ? undefined : { name: "hacked" })).status, 403);
  }
  assert.equal((await u.a.get("/api/boards")).body[0].share.active, true);
  // a new link replaces the old one
  const s2 = await u.a.post("/api/boards/plan/share");
  assert.equal((await guest.get(`/api/public/boards/${s.body.token}`)).status, 404);
  assert.equal((await u.a.del("/api/boards/plan/share")).status, 200);
  assert.equal((await guest.get(`/api/public/boards/${s2.body.token}`)).status, 404);
  const types = allAudit(u.user.id).map((e) => e.type);
  assert.equal(types.filter((x) => x === "board_shared").length, 2);
  assert.equal(types.filter((x) => x === "board_unshared").length, 1);
});

test("preferences / gamification allowlists, reminders and the companion route", async () => {
  const u = await signUp(t, email("prefs"));
  assert.equal((await u.a.get("/api/state/preferences")).body, null);
  const p = await u.a.put("/api/state/preferences", { reduceMotion: true, companionEnabled: true, id: "preferences" });
  assert.deepEqual(p.body, { reduceMotion: true, companionEnabled: true });
  assert.equal((await u.a.put("/api/state/preferences", { theme: "neon" })).body.code, "UNKNOWN_FIELD");
  assert.equal((await u.a.put("/api/state/gamification", { earned: ["first"], streak: { count: 1 }, completed: 3 })).status, 200);
  assert.equal((await u.a.get("/api/state/secrets")).status, 404);

  const r = await u.a.post("/api/reminders", { text: "submit the report", at: clock.now() + 60_000 });
  assert.equal(r.status, 200);
  assert.equal((await u.a.post("/api/reminders", { text: "x", at: clock.now(), extra: 1 })).body.code, "UNKNOWN_FIELD");
  const sock = connectSocket(t, u);
  const fired = [];
  sock.on("reminder", (x) => fired.push(x));
  await waitFor(() => sock.connected);
  t.srv.jobs.fireReminders();
  assert.equal(fired.length, 0);
  clock.advance(61_000);
  t.srv.jobs.fireReminders();
  await waitFor(() => fired.length === 1);
  assert.equal(fired[0].text, "submit the report");
  assert.equal((await u.a.get("/api/reminders")).body[0].fired, true);
  assert.equal((await u.a.del(`/api/reminders/${r.body.id}`)).status, 200);
  sock.close();

  // no AI key here: the client's built-in rules answer
  assert.deepEqual((await u.a.post("/api/cat/chat", { messages: [{ role: "user", text: "hi" }] })).body, { reply: "", reminder: null });
});

test("NFR-08: message text and chat previews are ciphertext in the database", async () => {
  const u = await signUp(t, email("enc"));
  await linkWhatsApp(t, u, [{ id: CHAT, name: "Course Group", isGroup: true, lastMessage: "the vault code is ZEBRA-4471", timestamp: Date.now() }]);
  await t.srv.deps.ingest.handleIncoming(u.user.id, msg(CHAT, "secret plan: meet at the lighthouse 7pm"));
  assert.equal((await u.a.get(`/api/chats/${enc}/messages`)).body[0].body, "secret plan: meet at the lighthouse 7pm");
  t.srv.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  const bytes = fs.readFileSync(t.config.dbFile);
  assert.ok(!bytes.includes("lighthouse"));
  assert.ok(!bytes.includes("ZEBRA-4471"));
  const row = t.srv.db.prepare("SELECT body_enc FROM messages WHERE user_id = ?").get(u.user.id);
  assert.match(row.body_enc, /^v1:/);
  // the key is not on the data volume
  const rel = path.relative(t.config.dataDir, t.config.keyFile);
  assert.ok(rel.startsWith(".."));
});

test("NFR-17: daily backup is encrypted, holds no message text, and only 7 days are kept", async () => {
  const u = await signUp(t, email("backup"));
  await linkWhatsApp(t, u);
  await t.srv.deps.ingest.handleIncoming(u.user.id, msg(CHAT, "backup canary text"));
  const dir = path.join(t.config.dataDir, "backups");
  const out = t.srv.jobs.backup();
  const raw = fs.readFileSync(out);
  assert.ok(!raw.includes("SQLite format"));
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "wp-bk-")), "restore.db");
  fs.writeFileSync(tmp, t.srv.cipher.decryptBuffer(raw));
  const copy = new DatabaseSync(tmp);
  assert.equal(copy.prepare("SELECT COUNT(*) AS n FROM messages").get().n, 0);
  assert.equal(copy.prepare("SELECT COUNT(*) AS n FROM chats WHERE last_message_enc IS NOT NULL").get().n, 0);
  assert.ok(copy.prepare("SELECT COUNT(*) AS n FROM users").get().n >= 1);
  copy.close();
  fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
  // the live database still has the message
  assert.equal(t.srv.db.prepare("SELECT COUNT(*) AS n FROM messages WHERE user_id = ?").get(u.user.id).n, 1);
  clock.advance(8 * DAY);
  t.srv.jobs.backup();
  assert.ok(!fs.existsSync(out), "backups older than 7 days are deleted");
  assert.ok(fs.readdirSync(dir).filter((f) => f.endsWith(".db.enc")).length >= 1);
});

test("FR-22: export needs a step-up, holds the user's data only, and is logged", async () => {
  const other = await signUp(t, email("other"));
  await other.a.put("/api/boards/theirs", kanban("Other person's board"));
  const u = await signUp(t, email("export"));
  await linkWhatsApp(t, u);
  await u.a.put("/api/boards/mine", kanban("My board"));
  await t.srv.deps.ingest.handleIncoming(u.user.id, msg(CHAT, "please send the slides"));
  assert.equal((await u.a.get("/api/me/export")).body.code, "STEP_UP_REQUIRED");
  await stepUp(t, u);
  const started = Date.now();
  const r = await u.a.get("/api/me/export");
  assert.ok(Date.now() - started < 60_000);
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-disposition"), /attachment/);
  for (const k of ["profile", "chatSettings", "messages", "planner", "boards", "reminders", "preferences", "auditEvents"]) assert.ok(k in r.body, k);
  assert.equal(r.body.profile.email, u.email);
  assert.equal(r.body.boards[0].name, "My board");
  const text = JSON.stringify(r.body);
  assert.ok(!text.includes(other.email) && !text.includes("Other person's board") && !text.includes(other.user.id));
  assert.ok(!text.includes("password_hash") && !text.includes("$argon2"));
  assert.equal(allAudit(u.user.id).filter((e) => e.type === "data_exported").length, 1);
});

test("FR-23: deleting the account unlinks, ends every session and erases everything but one content-free entry", async () => {
  const u = await signUp(t, email("delete"));
  await linkWhatsApp(t, u);
  await t.srv.deps.ingest.handleIncoming(u.user.id, msg(CHAT, "hello"));
  await u.a.put("/api/boards/b1", kanban());
  const second = agent(t.base);
  await second.post("/api/auth/login", { email: u.email, password: PASSWORD });
  const sessFile = path.join(t.config.dataDir, "wa-sessions", `${t.srv.deps.manager.sessionName(u.user.id)}.zip.enc`);
  assert.ok(fs.existsSync(sessFile));

  assert.equal((await u.a.post("/api/me/delete", { confirm: "DELETE" })).body.code, "STEP_UP_REQUIRED");
  await stepUp(t, u);
  assert.equal((await u.a.post("/api/me/delete", { confirm: "delete" })).status, 400);
  const r = await u.a.post("/api/me/delete", { confirm: "DELETE" });
  assert.deepEqual(r.body, { ok: true });

  assert.equal((await u.a.get("/api/auth/me")).status, 401);
  assert.equal((await second.get("/api/auth/me")).status, 401);
  assert.ok(!fs.existsSync(sessFile));
  const tables = t.srv.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((x) => x.name);
  let hits = 0;
  for (const name of tables) {
    for (const row of t.srv.db.prepare(`SELECT * FROM ${name}`).all()) {
      if (JSON.stringify(row).includes(u.user.id) || JSON.stringify(row).includes(u.email)) {
        hits++;
        assert.equal(name, "audit_events");
        assert.deepEqual([row.type, row.ip, row.user_agent, row.detail], ["account_deleted", null, null, null]);
      }
    }
  }
  assert.equal(hits, 1);
  // the email can be used again for a new account
  assert.equal((await agent(t.base).post("/api/auth/login", { email: u.email, password: PASSWORD })).status, 401);

  // removed after 180 days like every audit entry (NFR-13)
  clock.advance(181 * DAY);
  t.srv.jobs.daily();
  assert.equal(allAudit(u.user.id).length, 0);
});

test("FR-24: one entry per event with time, account, type, IP and user agent; never secrets; no edit route", async () => {
  const e = email("audit");
  const u = await signUp(t, e);
  const before = allAudit(u.user.id).length;
  await agent(t.base).post("/api/auth/login", { email: e, password: "wrong-password-zz" });
  await agent(t.base).post("/api/auth/login", { email: e, password: PASSWORD }, { "user-agent": "AuditTest/1.0" });
  const after = allAudit(u.user.id).slice(before);
  assert.deepEqual(after.map((x) => x.type).sort(), ["signin_failure", "signin_success"]);
  const ok = after.find((x) => x.type === "signin_success");
  assert.equal(ok.user_agent, "AuditTest/1.0");
  assert.ok(ok.ip && ok.at && ok.account_id === u.user.id);

  const all = JSON.stringify(t.srv.db.prepare("SELECT * FROM audit_events").all());
  assert.ok(!all.includes(PASSWORD) && !all.includes("wrong-password-zz") && !all.includes("@example.com"));
  for (const m of t.mail) { const c = m.text.match(/\b(\d{6})\b/); if (c) assert.ok(!all.includes(`"${c[1]}"`)); }

  const list = await u.a.get("/api/me/audit");
  assert.ok(list.body.length >= 3);
  assert.ok(list.body.every((x) => "type" in x && "at" in x && "ip" in x && "userAgent" in x));
  const id = list.body[0].id;
  for (const [m, p] of [["put", `/api/me/audit/${id}`], ["patch", `/api/me/audit/${id}`], ["del", `/api/me/audit/${id}`], ["del", "/api/me/audit"]]) {
    assert.equal((await u.a[m](p, m === "del" ? undefined : { type: "x" })).status, 404, `${m} ${p}`);
  }
  assert.throws(() => t.srv.db.prepare("UPDATE audit_events SET type = 'x' WHERE id = ?").run(id), /append-only/);
});

test("FR-27: admin sees health and events, never user content; meeting-domain list is admin-only", async () => {
  const member = await signUp(t, email("member"));
  assert.equal((await member.a.get("/api/admin/health")).status, 403);
  const admin = await adminSession();
  const h = await admin.a.get("/api/admin/health");
  assert.equal(h.status, 200);
  assert.deepEqual(Object.keys(h.body.quota), ["ai", "email"]);
  assert.equal(h.body.classifier.mode, "keyword");
  for (const p of ["/api/chats", "/api/meetings", "/api/boards", "/api/whatsapp", "/api/reminders", `/api/chats/${enc}/messages`]) {
    const r = await admin.a.get(p);
    assert.deepEqual([r.status, r.body.code], [403, "ADMIN_FORBIDDEN"], p);
  }
  const denied = allAudit(admin.user.id).filter((e) => e.type === "admin_access_denied");
  assert.ok(denied.length >= 6);
  assert.ok(denied.every((e) => !/@/.test(e.detail)));

  const ev = await admin.a.get("/api/admin/events?type=signin_success&limit=5");
  assert.ok(ev.body.length > 0 && ev.body.every((x) => x.type === "signin_success" && x.accountId && !("email" in x) && !("detail" in x)));

  // approved meeting services (FR-18)
  assert.equal((await member.a.put("/api/admin/meeting-domains", { domains: ["evil.example"] })).status, 403);
  const d = await admin.a.put("/api/admin/meeting-domains", { domains: ["zoom.us", "jitsi.example.org"] });
  assert.deepEqual(d.body.domains, ["zoom.us", "jitsi.example.org"]);
  assert.deepEqual((await member.a.get("/api/meeting-domains")).body.domains, ["zoom.us", "jitsi.example.org"]);
  assert.equal((await admin.a.put("/api/admin/meeting-domains", { domains: ["not a domain"] })).status, 400);
  assert.ok(allAudit(admin.user.id).some((e) => e.type === "meeting_domains_changed"));
  await admin.a.put("/api/admin/meeting-domains", { domains: ["zoom.us", "meet.google.com", "teams.microsoft.com", "teams.live.com", "webex.com", "whereby.com"] });
});

test("NFR-09: calling every endpoint with another account's ids never reads or changes their data", async () => {
  const b = await signUp(t, email("victim"));
  await linkWhatsApp(t, b);
  await stepUp(t, b);
  await b.a.patch(`/api/chats/${enc}`, { aiEnabled: true });
  await t.srv.deps.ingest.handleIncoming(b.user.id, msg(CHAT, "Zoom call at 5pm https://zoom.us/j/1"));
  await t.srv.deps.ingest.handleIncoming(b.user.id, msg(CHAT, "please send the report by friday"));
  await t.srv.deps.ingest.handleIncoming(b.user.id, msg(CHAT, "Office closed monday, holiday notice"));
  await b.a.put("/api/boards/victim-board", kanban("Victim board"));
  const rem = (await b.a.post("/api/reminders", { text: "victim reminder", at: clock.now() + DAY })).body;
  const bm = (await b.a.get("/api/meetings")).body[0];
  const bt = (await b.a.get("/api/tasks")).body[0];
  const ba = (await b.a.get("/api/announcements")).body[0];
  const bSessions = (await b.a.get("/api/sessions")).body;
  assert.ok(bm && bt && ba);
  const snapshot = JSON.stringify(t.srv.deps.planner.listAll(b.user.id)) + JSON.stringify(t.srv.deps.boards.list(b.user.id));

  const a = await signUp(t, email("attacker"));
  await stepUp(t, a);
  const calls = [
    ["get", `/api/chats/${enc}/messages`], ["patch", `/api/chats/${enc}`, { aiEnabled: false }], ["post", `/api/chats/${enc}/messages`, { text: "x" }],
    ["patch", `/api/meetings/${bm.id}`, { title: "pwned" }], ["del", `/api/meetings/${bm.id}`],
    ["patch", `/api/tasks/${bt.id}`, { done: true }], ["del", `/api/tasks/${bt.id}`],
    ["patch", `/api/announcements/${ba.id}`, { pinned: true }], ["del", `/api/announcements/${ba.id}`],
    ["get", `/api/items/meeting/${bm.id}/source`], ["get", `/api/items/task/${bt.id}/source`],
    ["del", "/api/boards/victim-board"], ["post", "/api/boards/victim-board/share"], ["del", "/api/boards/victim-board/share"],
    ["del", `/api/reminders/${rem.id}`], ["del", `/api/sessions/${bSessions[0].id}`],
  ];
  for (const [m, p, body] of calls) {
    const r = await a.a[m](p, m === "get" || m === "del" ? undefined : body);
    assert.ok(r.status >= 400, `${m.toUpperCase()} ${p} → ${r.status}`);
  }
  // reads come back empty for the attacker
  for (const p of ["/api/chats", "/api/meetings", "/api/tasks", "/api/announcements", "/api/boards", "/api/reminders"]) {
    assert.deepEqual((await a.a.get(p)).body, [], p);
  }
  // PUT is an upsert into the caller's own space: it must not touch the victim's board
  await a.a.put("/api/boards/victim-board", kanban("Attacker copy"));
  assert.equal(t.srv.deps.boards.list(b.user.id)[0].name, "Victim board");
  assert.equal(JSON.stringify(t.srv.deps.planner.listAll(b.user.id)) + JSON.stringify(t.srv.deps.boards.list(b.user.id)), snapshot);
  assert.equal((await b.a.get("/api/auth/me")).status, 200);
  assert.ok(t.srv.deps.ingest.aiEnabled(b.user.id, CHAT));
});
