import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { io as ioClient } from "socket.io-client";
import { createServer } from "../src/app.js";
import { loadConfig } from "../src/config.js";

export const ORIGIN = "http://localhost:8080";
export const PASSWORD = "Correct-Horse-Battery-9";

/** Stand-in for the real WhatsApp bridge: no Chromium, driven by the test. */
export class FakeWhatsApp extends EventEmitter {
  static instances = [];
  constructor({ userId, clientId, store }) {
    super();
    Object.assign(this, { userId, clientId, store });
    this.status = "not_linked";
    this.qr = null;
    this.me = null;
    this.error = null;
    this.running = false;
    this.sent = [];
    this.logoutReachable = true;
    FakeWhatsApp.instances.push(this);
  }
  static forUser(userId) { return [...FakeWhatsApp.instances].reverse().find((f) => f.userId === userId); }
  state() { return { status: this.status, qr: this.qr, me: this.me, error: this.error }; }
  _set(status, extra = {}) { this.status = status; Object.assign(this, extra); this.emit("state", this.state()); }
  async start({ restoring = false } = {}) { this.running = true; this._set(restoring ? "reconnecting" : "starting"); }
  showQr() { this._set("waiting_for_scan", { qr: "data:image/png;base64,FAKEQR" }); }
  async completeLink(me = { name: "Test User", number: "923001234567" }) {
    // what RemoteAuth would do: archive the profile through the store
    const zip = path.join(this.store.liveDir, `RemoteAuth-${this.clientId}.zip`);
    fs.mkdirSync(path.dirname(zip), { recursive: true });
    fs.writeFileSync(zip, Buffer.from("PK-fake-session-archive"));
    await this.store.save({ session: `RemoteAuth-${this.clientId}` });
    fs.rmSync(zip);
    this.me = me;
    this._set("linked", { qr: null });
    this.emit("linked", me);
  }
  async logout() {
    this.running = false;
    this.me = null;
    this._set("not_linked");
    return this.logoutReachable;
  }
  async shutdown({ persist = true } = {}) { this.running = false; this._set(persist ? "disconnected" : "not_linked"); }
  async sendMessage(chatId, text) { this.sent.push({ chatId, text }); return `sent_${this.sent.length}`; }
  async refreshMessages() { return []; }
  ensureChatsSynced() {}
}

/** A fetch that fails: used when no AI service should be reachable. */
export const offlineFetch = async () => { throw new Error("network disabled in tests"); };

export async function startTestServer({ overrides = {}, fetch = offlineFetch, onAiPayload } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wp-test-"));
  const mail = [];
  const mailer = { async send(to, tpl) { mail.push({ to, ...tpl }); return true; } };
  const config = loadConfig({
    dataDir: path.join(root, "data"),
    dbFile: path.join(root, "data", "test.db"),
    keyFile: path.join(root, "keys", "data.key"),
    waLiveDir: path.join(root, "live"),
    corsOrigins: [ORIGIN],
    publicAppUrl: ORIGIN,
    ...overrides,
  }, {}); // empty env: tests never read the developer's .env
  const srv = await createServer({ config, mailer, WhatsAppService: FakeWhatsApp, fetch, onAiPayload, sweepMs: 200 });
  const port = await srv.listen(0);
  const base = `http://127.0.0.1:${port}`;
  return {
    srv, base, mail, root, config, port,
    lastCode(email) {
      const m = [...mail].reverse().find((x) => x.to === email && /\b\d{6}\b/.test(x.text));
      return m ? m.text.match(/\b(\d{6})\b/)[1] : null;
    },
    async close() {
      await srv.close();
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

/** Minimal HTTP client with a cookie jar. */
export function agent(base, { origin = ORIGIN } = {}) {
  let cookie = "";
  let bearer = null;
  async function request(method, p, body, headers = {}) {
    const h = { ...headers };
    if (body !== undefined) h["content-type"] = "application/json";
    if (cookie) h.cookie = cookie;
    if (bearer) h.authorization = `Bearer ${bearer}`;
    if (origin && method !== "GET") h.origin = origin;
    const res = await fetch(base + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const c of res.headers.getSetCookie?.() || []) {
      const [kv] = c.split(";");
      const i = kv.indexOf("=");
      if (kv.slice(0, i) === "wp_session") cookie = kv.slice(i + 1) ? kv : "";
    }
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = text; }
    return { status: res.status, body: json, headers: res.headers };
  }
  return {
    get: (p, h) => request("GET", p, undefined, h),
    post: (p, b = {}, h) => request("POST", p, b, h),
    put: (p, b = {}, h) => request("PUT", p, b, h),
    patch: (p, b = {}, h) => request("PATCH", p, b, h),
    del: (p, h) => request("DELETE", p, undefined, h),
    get cookie() { return cookie; },
    set cookie(v) { cookie = v; },
    useBearer(t) { bearer = t; },
  };
}

export async function signUp(t, email, password = PASSWORD) {
  const a = agent(t.base);
  const r = await a.post("/api/auth/signup", { email, password, acceptPrivacy: true, privacyVersion: t.config.privacyVersion });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  const v = await a.post("/api/auth/verify-email", { email, password, code: t.lastCode(email) });
  assert.equal(v.status, 200, JSON.stringify(v.body));
  return { a, user: v.body.user, email, password };
}

export async function stepUp(t, u) {
  const r = await u.a.post("/api/stepup/request");
  assert.equal(r.status, 202, JSON.stringify(r.body));
  const v = await u.a.post("/api/stepup/verify", { code: t.lastCode(u.email) });
  assert.equal(v.status, 200, JSON.stringify(v.body));
  return v.body;
}

/** Link WhatsApp through the API and finish the (fake) scan. */
export async function linkWhatsApp(t, u, chats = [{ id: "group-1@g.us", name: "Course Group", isGroup: true, lastMessage: "hi", timestamp: Date.now(), unread: 0 }]) {
  const r = await u.a.post("/api/whatsapp/link");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const fake = FakeWhatsApp.forUser(u.user.id);
  fake.showQr();
  await fake.completeLink();
  t.srv.deps.ingest.upsertChats(u.user.id, chats);
  return fake;
}

export function connectSocket(t, u) {
  return ioClient(t.base, { transports: ["websocket"], extraHeaders: { cookie: u.a.cookie, origin: ORIGIN }, reconnection: false, forceNew: true });
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function waitFor(fn, ms = 3000, step = 20) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("waitFor timed out");
    await sleep(step);
  }
}

export function msg(chatId, body, extra = {}) {
  return {
    id: `false_${chatId}_${Math.random().toString(36).slice(2)}`,
    chatId, chatName: "Course Group", isGroup: true, fromName: "Ayesha", body, timestamp: Date.now(), fromMe: false, ...extra,
  };
}
