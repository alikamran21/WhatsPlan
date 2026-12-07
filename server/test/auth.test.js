import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { clock } from "../src/clock.js";
import { codeAt } from "../src/auth/totp.js";
import { startTestServer, agent, signUp, stepUp, connectSocket, waitFor, PASSWORD, ORIGIN, sleep } from "./helpers.js";

const T0 = Date.parse("2026-12-08T10:00:00Z");
const MIN = 60_000;
const HOUR = 60 * MIN;
let t;
let n = 0;
const email = (tag) => `${tag}-${++n}@example.com`;

before(async () => {
  clock.set(T0);
  t = await startTestServer({ overrides: { adminEmails: ["admin-boss@example.com"] } });
});
after(async () => { await t.close(); clock.reset(); });
beforeEach(() => clock.set(clock.now() + 2 * HOUR)); // fresh hourly code budget per test

const auditTypes = (userId) => t.srv.deps.audit.listForAccount(userId, { limit: 500 }).map((e) => e.type);

test("FR-01: an account is activated only by the emailed 6-digit code", async () => {
  const e = email("signup");
  const a = agent(t.base);
  const r = await a.post("/api/auth/signup", { email: e, password: PASSWORD, acceptPrivacy: true, privacyVersion: t.config.privacyVersion });
  assert.equal(r.status, 202);
  assert.deepEqual(r.body, { ok: true, next: "verify" });
  const code = t.lastCode(e);
  assert.match(code, /^\d{6}$/);

  // wrong code → still inactive
  const wrong = await a.post("/api/auth/verify-email", { email: e, password: PASSWORD, code: code === "000000" ? "111111" : "000000" });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.body.code, "INVALID_CODE");
  const login = await agent(t.base).post("/api/auth/login", { email: e, password: PASSWORD });
  assert.equal(login.body.verificationRequired, true); // not usable yet

  // correct code more than 10 minutes later → expired, still inactive
  const late = t.lastCode(e);
  clock.advance(10 * MIN + 1000);
  const exp = await a.post("/api/auth/verify-email", { email: e, password: PASSWORD, code: late });
  assert.equal(exp.status, 400);
  assert.equal(exp.body.code, "CODE_EXPIRED");

  // a fresh code works and signs the user in
  await a.post("/api/auth/resend", { email: e });
  const ok = await a.post("/api/auth/verify-email", { email: e, password: PASSWORD, code: t.lastCode(e) });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.user.email, e);
  assert.ok(a.cookie.startsWith("wp_session="));
  const me = await a.get("/api/auth/me");
  assert.equal(me.status, 200);
  assert.ok(me.body.user.privacyAcceptedAt);
  assert.ok(auditTypes(ok.body.user.id).includes("account_created"));
});

test("UC-01 4a: signing up with a registered address gives the same answer and emails the owner a notice", async () => {
  const u = await signUp(t, email("owner"));
  const before = t.mail.length;
  const r = await agent(t.base).post("/api/auth/signup", { email: u.email.toUpperCase(), password: "another-pass-123x", acceptPrivacy: true, privacyVersion: t.config.privacyVersion });
  assert.equal(r.status, 202);
  assert.deepEqual(r.body, { ok: true, next: "verify" });
  const sent = t.mail.slice(before);
  assert.equal(sent.length, 1);
  assert.match(sent[0].subject, /already|tried/i);
  assert.ok(!/\b\d{6}\b/.test(sent[0].text));
  // old password still works
  assert.equal((await agent(t.base).post("/api/auth/login", { email: u.email, password: PASSWORD })).status, 200);
});

test("NFR-05: sign-up refuses short and breached passwords; privacy acceptance is required", async () => {
  const a = agent(t.base);
  const base = { email: email("pw"), acceptPrivacy: true, privacyVersion: t.config.privacyVersion };
  let r = await a.post("/api/auth/signup", { ...base, password: "abcdefghijk" });
  assert.deepEqual([r.status, r.body.code, r.body.reason], [400, "VALIDATION", "too_short"]);
  r = await a.post("/api/auth/signup", { ...base, password: "Password123456" });
  assert.deepEqual([r.status, r.body.reason], [400, "breached"]);
  r = await a.post("/api/auth/signup", { ...base, password: PASSWORD, acceptPrivacy: false });
  assert.deepEqual([r.status, r.body.field], [400, "acceptPrivacy"]);
  r = await a.post("/api/auth/signup", { ...base, password: PASSWORD, extra: 1 });
  assert.deepEqual([r.status, r.body.code], [400, "UNKNOWN_FIELD"]);
});

test("FR-02: 5 failures lock sign-in for 15 minutes with the same message; owner is emailed", async () => {
  const u = await signUp(t, email("lock"));
  const a = agent(t.base);
  for (let i = 0; i < 5; i++) {
    const r = await a.post("/api/auth/login", { email: u.email, password: "wrong-password-xx" });
    assert.equal(r.status, 401);
    assert.equal(r.body.error, "Email or password is incorrect");
  }
  const locked = await a.post("/api/auth/login", { email: u.email, password: PASSWORD });
  assert.equal(locked.status, 401);
  assert.equal(locked.body.error, "Email or password is incorrect");
  assert.ok(auditTypes(u.user.id).includes("account_locked"));
  assert.ok(t.mail.some((m) => m.to === u.email && /locked/i.test(m.subject)));

  clock.advance(14 * MIN);
  assert.equal((await a.post("/api/auth/login", { email: u.email, password: PASSWORD })).status, 401);
  clock.advance(1 * MIN + 1000);
  assert.equal((await a.post("/api/auth/login", { email: u.email, password: PASSWORD })).status, 200);

  // unknown email: same answer
  const ghost = await a.post("/api/auth/login", { email: "nobody@example.com", password: PASSWORD });
  assert.deepEqual([ghost.status, ghost.body.error], [401, "Email or password is incorrect"]);
});

test("FR-03: sessions end after 24 h idle, 14 days after sign-in, or at sign-out", async () => {
  const u = await signUp(t, email("sess"));
  // idle
  const idle = agent(t.base);
  await idle.post("/api/auth/login", { email: u.email, password: PASSWORD });
  clock.advance(24 * HOUR - MIN);
  assert.equal((await idle.get("/api/auth/me")).status, 200);
  clock.advance(24 * HOUR + MIN);
  assert.equal((await idle.get("/api/auth/me")).status, 401);

  // absolute: used an hour ago, but signed in 14 days ago
  const abs = agent(t.base);
  await abs.post("/api/auth/login", { email: u.email, password: PASSWORD });
  for (let d = 0; d < 14; d++) {
    clock.advance(23 * HOUR); // 322 h in total, never idle for 24 h
    assert.equal((await abs.get("/api/auth/me")).status, 200, `step ${d}`);
  }
  clock.advance(15 * HOUR); // 337 h after sign-in, last used 15 h ago
  assert.equal((await abs.get("/api/auth/me")).status, 401);

  // replay after sign-out
  const out = agent(t.base);
  await out.post("/api/auth/login", { email: u.email, password: PASSWORD });
  const saved = out.cookie;
  await out.post("/api/auth/logout");
  out.cookie = saved;
  assert.equal((await out.get("/api/auth/me")).status, 401);
  assert.ok(auditTypes(u.user.id).includes("signout"));
});

test("FR-04: list sessions, end one → 401 and its socket closes within 5 s", async () => {
  const u = await signUp(t, email("list"));
  const other = agent(t.base);
  await other.post("/api/auth/login", { email: u.email, password: PASSWORD }, { "user-agent": "LabPC" });
  const ext = agent(t.base);
  const er = await ext.post("/api/auth/login", { email: u.email, password: PASSWORD, client: "extension" });
  assert.ok(er.body.token);
  ext.useBearer(er.body.token);

  const list = (await u.a.get("/api/sessions")).body;
  assert.equal(list.length, 3);
  assert.equal(list.filter((s) => s.current).length, 1);
  assert.ok(list.some((s) => s.kind === "extension"));
  for (const s of list) for (const k of ["ip", "userAgent", "createdAt", "lastSeenAt"]) assert.ok(k in s);

  const socket = connectSocket(t, { a: other });
  await waitFor(() => socket.connected);
  let ended = false;
  socket.on("session:ended", () => { ended = true; });
  const lab = list.find((s) => s.userAgent === "LabPC");
  const started = Date.now();
  assert.equal((await u.a.del(`/api/sessions/${lab.id}`)).status, 200);
  await waitFor(() => !socket.connected, 5000);
  assert.ok(Date.now() - started < 5000);
  assert.ok(ended);
  assert.equal((await other.get("/api/auth/me")).status, 401);

  const rev = await u.a.post("/api/sessions/revoke-others");
  assert.equal(rev.body.revoked, 1);
  assert.equal((await ext.get("/api/auth/me")).status, 401);
  assert.equal((await u.a.get("/api/auth/me")).status, 200);
  assert.equal((await u.a.del("/api/sessions/not-a-session")).status, 404);
});

test("FR-05: authenticator app — valid, stale and foreign codes; recovery codes; admin gate", async () => {
  const u = await signUp(t, email("totp"));
  const setup = await u.a.post("/api/totp/setup");
  assert.match(setup.body.otpauthUrl, /^otpauth:\/\/totp\//);
  assert.match(setup.body.qr, /^data:image\/png;base64,/);
  const secret = setup.body.secret;
  const step = () => Math.floor(clock.now() / 30_000);
  const en = await u.a.post("/api/totp/enable", { code: codeAt(secret, step()) });
  assert.equal(en.status, 200);
  assert.equal(en.body.recoveryCodes.length, 10);

  clock.advance(30_000);
  const a = agent(t.base);
  assert.deepEqual((await a.post("/api/auth/login", { email: u.email, password: PASSWORD })).body, { totpRequired: true });
  assert.equal((await a.post("/api/auth/login", { email: u.email, password: PASSWORD, totp: codeAt(secret, step() - 2) })).status, 401);
  assert.equal((await a.post("/api/auth/login", { email: u.email, password: PASSWORD, totp: codeAt("JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP", step()) })).status, 401);
  const ok = await a.post("/api/auth/login", { email: u.email, password: PASSWORD, totp: codeAt(secret, step()) });
  assert.equal(ok.status, 200);
  // same code again (replay) is refused
  assert.equal((await agent(t.base).post("/api/auth/login", { email: u.email, password: PASSWORD, totp: codeAt(secret, step()) })).status, 401);
  // recovery code: once
  const rc = en.body.recoveryCodes[0];
  assert.equal((await agent(t.base).post("/api/auth/login", { email: u.email, password: PASSWORD, recoveryCode: rc })).status, 200);
  assert.equal((await agent(t.base).post("/api/auth/login", { email: u.email, password: PASSWORD, recoveryCode: rc })).status, 401);
  assert.ok(auditTypes(u.user.id).includes("recovery_code_used"));
  // disabling needs a step-up; the authenticator code counts as one (FR-10)
  assert.equal((await u.a.post("/api/totp/disable")).body.code, "STEP_UP_REQUIRED");
  assert.deepEqual((await u.a.get("/api/stepup")).body.methods, ["email", "totp"]);
  clock.advance(30_000);
  const su = await u.a.post("/api/stepup/verify", { totp: codeAt(secret, step()) });
  assert.equal(su.body.active, true);
  assert.equal((await u.a.post("/api/totp/disable")).status, 200);
  assert.ok(auditTypes(u.user.id).includes("totp_disabled"));

  // administrator: no dashboard until the factor is set up and used
  const admin = await signUp(t, "admin-boss@example.com");
  assert.equal(admin.user.role, "admin");
  const blocked = await admin.a.get("/api/admin/health");
  assert.deepEqual([blocked.status, blocked.body.code], [403, "TOTP_SETUP_REQUIRED"]);
  const as = (await admin.a.post("/api/totp/setup")).body;
  await admin.a.post("/api/totp/enable", { code: codeAt(as.secret, step()) });
  const health = await admin.a.get("/api/admin/health");
  assert.equal(health.status, 200);
  for (const k of ["uptimeSec", "accounts", "whatsapp", "classifier", "errors", "quota"]) assert.ok(k in health.body);
  assert.equal((await admin.a.post("/api/totp/disable")).status, 403);
});

test("FR-10: step-up check lasts 5 minutes (4:59 ok, 5:01 needs a new code); TOTP works as step-up", async () => {
  const u = await signUp(t, email("step"));
  assert.equal((await u.a.get("/api/stepup")).body.active, false);
  const r = await u.a.post("/api/stepup/request");
  assert.equal(r.status, 202);
  assert.match(r.body.sentTo, /•••@example\.com$/);
  const v = await u.a.post("/api/stepup/verify", { code: t.lastCode(u.email) });
  assert.equal(v.body.active, true);
  assert.equal(v.body.expiresAt - clock.now(), 5 * MIN);
  clock.advance(4 * MIN + 59_000);
  assert.equal((await u.a.get("/api/stepup")).body.active, true);
  clock.advance(2_000);
  assert.equal((await u.a.get("/api/stepup")).body.active, false);
  // the window is per session: another session of the same user is not stepped up
  await stepUp(t, u);
  const other = agent(t.base);
  await other.post("/api/auth/login", { email: u.email, password: PASSWORD });
  assert.equal((await other.get("/api/stepup")).body.active, false);
  // a code from the step-up request can't be reused
  const used = t.lastCode(u.email);
  assert.equal((await u.a.post("/api/stepup/verify", { code: used })).body.code, "INVALID_CODE");
});

test("NFR-07: codes expire at 10 minutes, die after 5 wrong tries, max 5 requests per hour", async () => {
  const u = await signUp(t, email("otp"));
  await u.a.post("/api/stepup/request");
  for (let i = 0; i < 4; i++) assert.equal((await u.a.post("/api/stepup/verify", { code: "999999" === t.lastCode(u.email) ? "999998" : "999999" })).body.code, "INVALID_CODE");
  const fifth = await u.a.post("/api/stepup/verify", { code: "999999" === t.lastCode(u.email) ? "999998" : "999999" });
  assert.deepEqual([fifth.status, fifth.body.code], [429, "TOO_MANY_ATTEMPTS"]);
  // the correct code no longer works (cancelled)
  assert.equal((await u.a.post("/api/stepup/verify", { code: t.lastCode(u.email) })).body.code, "INVALID_CODE");

  // 5 requests per hour (sign-up used one already in this hour)
  clock.advance(2 * HOUR);
  for (let i = 0; i < 5; i++) assert.equal((await u.a.post("/api/stepup/request")).status, 202);
  const sixth = await u.a.post("/api/stepup/request");
  assert.deepEqual([sixth.status, sixth.body.code], [429, "RATE_LIMITED"]);
});

test("NFR-06: no plain-text password or code anywhere in the database file", async () => {
  const u = await signUp(t, email("plain"));
  await u.a.post("/api/stepup/request");
  const code = t.lastCode(u.email);
  t.srv.db.exec("PRAGMA wal_checkpoint(FULL)");
  assert.ok(!fs.readFileSync(t.config.dbFile).includes(Buffer.from(PASSWORD)));
  const tables = t.srv.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name);
  for (const name of tables) {
    for (const row of t.srv.db.prepare(`SELECT * FROM ${name}`).all()) {
      for (const v of Object.values(row)) {
        assert.notEqual(String(v), code, `code stored in ${name}`);
        assert.notEqual(String(v), PASSWORD, `password stored in ${name}`);
      }
    }
  }
});

test("NFR-10: foreign origins are refused; CORS only for configured origins; unknown fields → 400", async () => {
  const evil = agent(t.base, { origin: "https://evil.example" });
  const r = await evil.post("/api/auth/login", { email: "x@example.com", password: PASSWORD });
  assert.deepEqual([r.status, r.body.code], [403, "FORBIDDEN"]);
  const pre = await fetch(`${t.base}/api/auth/me`, { headers: { origin: "https://evil.example" } });
  assert.equal(pre.headers.get("access-control-allow-origin"), null);
  const good = await fetch(`${t.base}/api/auth/me`, { headers: { origin: ORIGIN } });
  assert.equal(good.headers.get("access-control-allow-origin"), ORIGIN);
  assert.equal(good.headers.get("x-frame-options"), "DENY");
  // the extension may sign in from chrome-extension:// because it gets a token, not a cookie
  const u = await signUp(t, email("ext"));
  const ext = agent(t.base, { origin: "chrome-extension://abcdefghijklmnop" });
  const er = await ext.post("/api/auth/login", { email: u.email, password: PASSWORD, client: "extension" });
  assert.equal(er.status, 200);
  assert.equal(er.headers.get("set-cookie"), null);
  assert.equal((await ext.post("/api/auth/login", { email: u.email, password: PASSWORD })).status, 403);
  // socket from a foreign origin is refused
  const { io } = await import("socket.io-client");
  const s = io(t.base, { transports: ["websocket"], extraHeaders: { cookie: u.a.cookie, origin: "https://evil.example" }, reconnection: false, forceNew: true });
  let failed = false;
  s.on("connect_error", () => { failed = true; });
  await sleep(500);
  assert.ok(failed || !s.connected);
  s.close();
});

test("FR-01 race: a second sign-up for a pending address cannot hijack the victim's activation", async () => {
  const e = email("race");
  const victimPw = PASSWORD;
  const attackerPw = "attacker-chosen-pass-77";
  const victim = agent(t.base);
  const attacker = agent(t.base);
  const body = (password) => ({ email: e, password, acceptPrivacy: true, privacyVersion: t.config.privacyVersion });
  assert.equal((await victim.post("/api/auth/signup", body(victimPw))).status, 202);
  assert.equal((await attacker.post("/api/auth/signup", body(attackerPw))).status, 202); // replaces the pending password
  const code = t.lastCode(e); // lands in the victim's inbox

  // The victim enters the code with their own password: refused, generically — nothing gets activated.
  const r = await victim.post("/api/auth/verify-email", { email: e, password: victimPw, code });
  assert.deepEqual([r.status, r.body.code], [400, "INVALID_CODE"]);
  assert.equal(t.srv.db.prepare("SELECT status FROM users WHERE email = ?").get(e).status, "pending");
  // Repeated wrong passwords never burn the code (only code mismatches count toward the 5 tries)…
  for (let i = 0; i < 6; i++) await victim.post("/api/auth/verify-email", { email: e, password: `wrong-guess-${i}-xyz`, code });
  // …and the attacker, who has no inbox access, cannot activate without the code.
  assert.equal((await attacker.post("/api/auth/verify-email", { email: e, password: attackerPw, code: code === "000000" ? "111111" : "000000" })).status, 400);

  // The victim recovers by signing up again; the activated account carries the victim's password only.
  await victim.post("/api/auth/signup", body(victimPw));
  const ok = await victim.post("/api/auth/verify-email", { email: e, password: victimPw, code: t.lastCode(e) });
  assert.equal(ok.status, 200);
  assert.equal((await agent(t.base).post("/api/auth/login", { email: e, password: attackerPw })).status, 401);
  assert.equal((await agent(t.base).post("/api/auth/login", { email: e, password: victimPw })).status, 200);
});

test("verify-email: a wrong password does not consume the code; a missing password is refused", async () => {
  const e = email("keepcode");
  const a = agent(t.base);
  await a.post("/api/auth/signup", { email: e, password: PASSWORD, acceptPrivacy: true, privacyVersion: t.config.privacyVersion });
  const code = t.lastCode(e);
  for (let i = 0; i < 6; i++) {
    const r = await a.post("/api/auth/verify-email", { email: e, password: `not-the-password-${i}`, code });
    assert.equal(r.body.code, "INVALID_CODE");
  }
  assert.equal((await a.post("/api/auth/verify-email", { email: e, code })).body.code, "INVALID_CODE");
  assert.equal((await a.post("/api/auth/verify-email", { email: e, password: PASSWORD, code })).status, 200);
});

test("S-4: authenticator step-up and set-up allow 5 wrong codes per 15 minutes, then 429", async () => {
  const u = await signUp(t, email("totp-limit"));
  const setup = (await u.a.post("/api/totp/setup")).body;
  const step = () => Math.floor(clock.now() / 30_000);
  const wrong = (secret) => { const c = codeAt(secret, step()); return c === "000000" ? "111111" : String((Number(c) + 1) % 1_000_000).padStart(6, "0"); };

  // set-up: 5 wrong → refused even with the right code until the window passes
  for (let i = 0; i < 5; i++) assert.equal((await u.a.post("/api/totp/enable", { code: wrong(setup.secret) })).body.code, "INVALID_CODE");
  let r = await u.a.post("/api/totp/enable", { code: codeAt(setup.secret, step()) });
  assert.deepEqual([r.status, r.body.code], [429, "TOO_MANY_ATTEMPTS"]);
  clock.advance(15 * 60_000 + 1000);
  assert.equal((await u.a.post("/api/totp/enable", { code: codeAt(setup.secret, step()) })).status, 200);

  // step-up: same rule (the left-open lab session of scenario S-4)
  clock.advance(30_000);
  for (let i = 0; i < 5; i++) assert.equal((await u.a.post("/api/stepup/verify", { totp: wrong(setup.secret) })).body.code, "INVALID_CODE");
  r = await u.a.post("/api/stepup/verify", { totp: codeAt(setup.secret, step()) });
  assert.deepEqual([r.status, r.body.code], [429, "TOO_MANY_ATTEMPTS"]);
  assert.equal((await u.a.get("/api/stepup")).body.active, false);
  clock.advance(15 * 60_000 + 1000);
  r = await u.a.post("/api/stepup/verify", { totp: codeAt(setup.secret, step()) });
  assert.deepEqual([r.status, r.body.active], [200, true]);
  // a success resets the count
  assert.equal(t.srv.db.prepare("SELECT COUNT(*) AS n FROM totp_failures WHERE user_id = ?").get(u.user.id).n, 0);
});
