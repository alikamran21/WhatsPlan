import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import qrcode from "qrcode";
import wweb from "whatsapp-web.js";

const { Client, RemoteAuth } = wweb;

/**
 * RemoteAuth deletes the stored session on ANY non-accepted state (e.g.
 * CONFLICT when WhatsApp Web is opened elsewhere). We keep the encrypted
 * session in those cases so the link can come back without a new scan
 * (NFR-16) and only delete it on a real logout / unlink (FR-07).
 */
class KeepSessionRemoteAuth extends RemoteAuth {
  async disconnect() {
    clearInterval(this.backupSync);
    if (this.userDataDir) await fs.promises.rm(this.userDataDir, { recursive: true, force: true }).catch(() => {});
  }
  async logout() {
    await this.deleteRemoteSession().catch(() => {});
    await this.disconnect();
  }
}

const withTimeout = (p, ms, what = "operation") =>
  Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what} timed out`)), ms).unref?.())]);

const PHONE_RE = /^\+?[\d\s\-().]{6,}$/;

/** Status updates and channels are not chats; WhatsPlan never reads them. */
export const NOT_A_CHAT = /^status@broadcast$|@newsletter$/;

/**
 * Runs INSIDE WhatsApp Web (passed to page.evaluate, so it must stay
 * self-contained). whatsapp-web.js getChats() resolves every chat with
 * Promise.all, so one chat it cannot serialise (seen live as a minified
 * error "r") failed the whole list. Read only the fields we need, one chat at
 * a time, and skip the ones WhatsApp Web cannot describe.
 */
export function readChatsInPage() {
  const out = [];
  const list = window.require("WAWebCollections").Chat.getModelsArray();
  for (const c of list) {
    try {
      const id = c && c.id && c.id._serialized;
      if (!id || /^status@broadcast$|@newsletter$/.test(id)) continue;
      let title = "";
      try { title = c.formattedTitle || ""; } catch { /* getter can throw */ }
      let last = "";
      let lastMentions = [];
      try {
        const m = c.msgs && c.msgs.last && c.msgs.last();
        // media "body" can be a base64 thumbnail: only take real text
        if (m) last = m.type === "chat" ? String(m.body || "") : typeof m.caption === "string" ? m.caption : "";
        if (m && last) lastMentions = (m.mentionedJidList || []).map((w) => (w && (w._serialized || String(w))) || "").filter(Boolean);
      } catch { /* no last message */ }
      out.push({
        id,
        name: String(title || c.name || (c.contact && (c.contact.name || c.contact.pushname)) || c.id.user || ""),
        isGroup: c.id.server === "g.us",
        t: Number(c.t || 0),
        unread: Number(c.unreadCount || 0),
        last,
        lastMentions,
      });
    } catch { /* skip the one chat WhatsApp Web cannot describe */ }
  }
  return out;
}

/**
 * Runs INSIDE WhatsApp Web. Recent text messages of one chat, read per
 * message: the library's fetchMessages() goes through getChatById() and
 * getMessageModel(), and one chat or message it cannot serialise emptied the
 * whole thread. Media without a caption has no text and is left out.
 */
export async function readMessagesInPage(chatId, limit, sinceSec = 0) {
  const chat = window.require("WAWebCollections").Chat.get(chatId);
  if (!chat) return { messages: [], inMemory: 0, loadError: "chat not found" };
  const keep = (m) => { try { return Boolean(m) && !m.isNotification; } catch { return false; } };
  // Message fields are read defensively: depending on the WhatsApp Web build
  // a value is a plain property, a model attribute or only in serialize().
  const pick = (m, key) => {
    const tries = [() => m[key], () => m.get && m.get(key), () => m.attributes && m.attributes[key], () => m.serialize()[key]];
    for (const f of tries) { try { const v = f(); if (v !== undefined && v !== null) return v; } catch { /* next */ } }
    return undefined;
  };
  const tsOf = (m) => Number(pick(m, "t")) || 0;
  const idOf = (m) => {
    const k = pick(m, "id");
    if (!k) return "";
    if (typeof k === "string") return k;
    try { return String(k._serialized || (typeof k.toString === "function" ? k.toString() : "")); } catch { return ""; }
  };
  let msgs = chat.msgs.getModelsArray().filter(keep);
  const inMemory = msgs.length;
  let loadError = "";
  try {
    const loader = window.require("WAWebChatLoadMessages");
    // Only the retention window is kept, so stop as soon as the oldest loaded
    // message is older than it (seen live: 3 slow loads for history then dropped).
    const oldest = () => msgs.reduce((m, x) => Math.min(m, tsOf(x) || Infinity), Infinity);
    for (let i = 0; i < 3 && msgs.length < limit && oldest() > sinceSec; i++) {
      let more;
      // the call's signature changed between WhatsApp Web versions
      try { more = await loader.loadEarlierMsgs({ chat }); } catch { more = await loader.loadEarlierMsgs(chat); }
      if (!more || !more.length) break;
      msgs = [...more.filter(keep), ...msgs];
    }
  } catch (e) { loadError = String((e && e.message) || e).slice(0, 120); /* use what is already loaded */ }
  msgs.sort((a, b) => tsOf(a) - tsOf(b));
  let skipped = 0;
  msgs = msgs.filter((m) => { const t = tsOf(m); if (!t) { skipped++; return false; } return t >= sinceSec; });
  const out = [];
  for (const m of msgs.slice(-limit)) {
    try {
      const type = pick(m, "type");
      const caption = pick(m, "caption");
      const body = type === "chat" ? String(pick(m, "body") || "") : typeof caption === "string" ? caption : "";
      if (!body) continue;
      let mentions = [];
      try { mentions = (pick(m, "mentionedJidList") || []).map((w) => (w && (w._serialized || String(w))) || "").filter(Boolean); } catch { /* none */ }
      const id = idOf(m);
      const t = tsOf(m);
      if (!id || id === "[object Object]" || !t) { skipped++; continue; }
      out.push({
        id,
        stanza: String((pick(m, "id") || {}).id || ""),
        fromMe: Boolean((pick(m, "id") || {}).fromMe),
        body,
        t,
        notifyName: String(pick(m, "notifyName") || (m.senderObj && (m.senderObj.pushname || m.senderObj.name)) || ""),
        mentions,
      });
    } catch { /* skip a message WhatsApp Web cannot describe */ }
  }
  return { messages: out, inMemory, loadError, skipped };
}

/**
 * Runs INSIDE WhatsApp Web. A mention arrives in the text as "@<id digits>"
 * (seen live: "@19164680962281 Can you please…"), where the WhatsApp app shows
 * the person's name. Replace each with "@You" for the linked account or the
 * contact's name, never digits (they can be phone numbers, NFR-11).
 * batch: [{ text, ids: ["<user>@lid" | "<user>@c.us", …] }] → [{ text, mentionsMe }]
 */
export function nameMentionsInPage(batch, myPhoneUser) {
  const me = new Set(myPhoneUser ? [String(myPhoneUser)] : []);
  try {
    const U = window.require("WAWebUserPrefsMeUser");
    for (const f of ["getMaybeMeUser", "getMaybeMeLidUser", "getMaybeMePnUser"]) {
      try { const w = U[f] && U[f](); if (w) me.add(String(w.user || String(w._serialized || "").split("@")[0])); } catch { /* not in this version */ }
    }
  } catch { /* module renamed: fall back to the phone number */ }
  let Contact = null;
  try { Contact = window.require("WAWebCollections").Contact; } catch { /* no contact store */ }
  const nameOf = (id) => {
    try {
      const c = Contact && Contact.get(id);
      const n = c && (c.name || c.pushname || c.verifiedName || "");
      return n && !/^\+?[\d\s\-().]{6,}$/.test(n) ? String(n) : "";
    } catch { return ""; }
  };
  return batch.map(({ text, ids }) => {
    let out = String(text || "");
    let mentionsMe = false;
    for (const id of ids || []) {
      const user = String(id).split("@")[0];
      if (!user || !out.includes("@" + user)) continue;
      const isMe = me.has(user);
      if (isMe) mentionsMe = true;
      out = out.split("@" + user).join("@" + (isMe ? "You" : nameOf(id) || "member"));
    }
    // Digits left in the text: the mention list can carry the other form of an
    // id (phone vs LID) than the text does (seen live), so check them directly.
    out = out.replace(/@(\d{6,})/g, (all, digits) => {
      if (me.has(digits)) { mentionsMe = true; return "@You"; }
      return "@" + (nameOf(digits + "@lid") || nameOf(digits + "@c.us") || "member");
    });
    return { text: out, mentionsMe };
  });
}

/** One id per message whatever form WhatsApp used for it (live vs history,
 *  phone vs LID participant): the chat plus WhatsApp's own message id. */
export function msgKey(chatId, rawId) {
  const stanza = rawId && typeof rawId === "object" ? rawId.id : "";
  return stanza ? `${chatId}_${stanza}` : String((rawId && rawId._serialized) || rawId || "");
}

/** Same idea for one chat (used when the library's getChat() fails). */
export function readChatInPage(chatId) {
  try {
    const c = window.require("WAWebCollections").Chat.get(chatId);
    if (!c) return null;
    let title = "";
    try { title = c.formattedTitle || ""; } catch { /* getter can throw */ }
    return { name: String(title || c.name || c.id.user || ""), isGroup: c.id.server === "g.us" };
  } catch { return null; }
}

/**
 * One WhatsApp linked device for one WhatsPlan account. Emits:
 *   "state" (state), "linked" (me), "chats" (chat[]), "message" (msg),
 *   "logged_out" (reason), "error" (err)
 * The manager owns persistence; this class only talks to WhatsApp Web.
 */
export class WhatsAppService extends EventEmitter {
  constructor({ userId, clientId, config, store }) {
    super();
    this.userId = userId;
    this.clientId = clientId;
    this.config = config;
    this.store = store;
    this.client = null;
    this.status = "not_linked";
    this.qr = null;
    this.me = null;
    this.error = null;
    this._stopping = false;
    this._reconnectTries = 0;
    this._syncing = false;
    this._lastSyncOk = 0;
    this._syncLoop = null;
  }

  get running() { return !!this.client; }
  get liveProfileDir() { return path.join(this.config.waLiveDir, `RemoteAuth-${this.clientId}`); }

  state() { return { status: this.status, qr: this.qr, me: this.me, error: this.error }; }

  _set(status, extra = {}) {
    this.status = status;
    Object.assign(this, extra);
    this.emit("state", this.state());
  }

  // Chromium refuses to start when a killed container left profile locks behind.
  _clearStaleLocks() {
    const walk = (dir) => {
      let entries = [];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        const p = path.join(dir, e.name);
        if (/^Singleton(Lock|Cookie|Socket)$/.test(e.name)) fs.rmSync(p, { force: true });
        else if (e.isDirectory()) walk(p);
      }
    };
    walk(this.liveProfileDir);
  }

  /** Starts linking (or restoring). Returns immediately; progress arrives as "state" events. */
  async start({ restoring = false } = {}) {
    if (this.client) return;
    this._stopping = false;
    this._set(restoring ? "reconnecting" : "starting", { qr: null, error: null });
    fs.mkdirSync(this.config.waLiveDir, { recursive: true, mode: 0o700 });
    this._clearStaleLocks();

    const client = new Client({
      authStrategy: new KeepSessionRemoteAuth({
        clientId: this.clientId,
        dataPath: this.config.waLiveDir, // decrypted profile lives here only while running
        store: this.store, // encrypted archive on the data volume (NFR-08)
        backupSyncIntervalMs: 5 * 60_000,
      }),
      qrMaxRetries: 5, // UC-03 2a
      // The library caches WhatsApp Web's index page in ./.wwebjs_cache by
      // default, i.e. under /app, which the non-root container user cannot
      // write: linking then failed right after the scan. Keep it with the
      // live profile instead (never on the data volume).
      webVersionCache: { type: "local", path: path.join(this.config.waLiveDir, ".wwebjs_cache") },
      puppeteer: {
        headless: true,
        executablePath: this.config.chromiumPath,
        protocolTimeout: 120_000,
        // NFR-14: no --no-sandbox — Chromium keeps its sandbox and runs as a non-root user.
        args: ["--disable-gpu", "--disable-extensions", "--no-first-run", "--disable-background-timer-throttling", "--disable-renderer-backgrounding"],
      },
    });
    this.client = client;

    // Progress log: a short account tag only, never the QR, numbers or emails.
    const tag = `[wa] ${String(this.userId).slice(0, 8)}`;
    console.log(`${tag} starting WhatsApp Web (${restoring ? "restore" : "new link"})`);
    let lastPct = -1;
    client.on("loading_screen", (pct) => {
      if (pct !== lastPct) console.log(`${tag} loading ${pct}%`);
      lastPct = pct;
    });

    // The library waits for WhatsApp Web with no time limit, so a stall used to
    // leave the UI on "Starting…" forever. Give up after a while and say so.
    let progressed = false;
    const watchdogMs = this.config.waStartTimeoutMs ?? 150_000;
    const watchdog = setTimeout(() => {
      if (progressed || this.client !== client) return;
      console.warn(`${tag} WhatsApp Web did not reach the QR / sign-in step within ${Math.round(watchdogMs / 1000)} s; stopping it`);
      this.client = null;
      this.emit("error", new Error("WhatsApp Web start timed out"));
      this._set("disconnected", { qr: null, error: "WhatsApp took too long to start — try again" });
      client.destroy().catch(() => {});
    }, watchdogMs);
    watchdog.unref?.();
    const progress = () => { progressed = true; this._startRetried = false; clearTimeout(watchdog); };

    client.on("qr", async (qr) => {
      progress();
      // A restore that asks for a QR means the stored session is no longer valid.
      try { this.qr = await qrcode.toDataURL(qr); } catch { this.qr = null; }
      if (this.status !== "waiting_for_scan") console.log(`${tag} QR code ready`);
      this._set("waiting_for_scan"); // the QR itself is never logged (FR-06)
    });
    client.on("authenticated", () => {
      progress();
      console.log(`${tag} authenticated`);
      if (this.status === "waiting_for_scan") this._set("starting", { qr: null });
    });
    client.on("ready", () => {
      progress();
      console.log(`${tag} linked and ready`);
      this._reconnectTries = 0;
      const wid = client.info?.wid;
      this.me = { name: client.info?.pushname || null, number: wid?.user || null };
      this._set("linked", { qr: null, error: null });
      this.emit("linked", this.me);
      this._startChatSyncLoop();
    });
    client.on("disconnected", (reason) => this._onDisconnected(client, reason));
    client.on("message_create", (m) => this._onMessage(m).catch((e) => this.emit("error", e)));

    client.initialize().catch((e) => {
      clearTimeout(watchdog);
      console.warn(`${tag} could not start WhatsApp Web:`, e.message);
      this.emit("error", e);
      client.destroy().catch(() => {});
      if (this.client !== client) return;
      this.client = null;
      // A cold start sometimes loses a race inside whatsapp-web.js ("reading
      // 'Socket'"); one quiet retry fixes it, a second failure is reported.
      if (!this._startRetried && !this._stopping) {
        this._startRetried = true;
        console.log(`${tag} retrying once`);
        setTimeout(() => { if (!this.client && !this._stopping) this.start({ restoring }).catch(() => {}); }, 3000).unref?.();
        return;
      }
      this._startRetried = false;
      this._set("disconnected", { qr: null, error: "WhatsApp could not start — try again shortly" });
    });
  }

  _onDisconnected(client, reason) {
    if (client !== this.client) return;
    this._stopChatSyncLoop();
    this.client = null;
    this.qr = null;
    client.destroy().catch(() => {});
    if (this._stopping) return;
    console.warn("[wa] disconnected:", reason);
    if (reason === "Max qrcode retries reached") {
      this._set("not_linked", { error: "QR code expired 5 times — try again later" });
    } else if (["LOGOUT", "UNPAIRED", "UNPAIRED_IDLE"].includes(reason)) {
      this.me = null;
      this._set("not_linked", { error: null });
      this.emit("logged_out", reason);
    } else if (this._reconnectTries < 3) {
      // NFR-16: come back from the encrypted session without a new scan.
      this._reconnectTries++;
      this._set("reconnecting");
      setTimeout(() => this.start({ restoring: true }).catch(() => {}), 5000 * this._reconnectTries).unref?.();
    } else {
      this._set("disconnected", { error: "Lost the connection to WhatsApp" });
    }
  }

  /** FR-07: sign the linked device out. Resolves true when WhatsApp confirmed it. */
  async logout(timeoutMs = 15_000) {
    const client = this.client;
    if (!client) return false;
    this._stopping = true;
    this._stopChatSyncLoop();
    let reached = false;
    try { await withTimeout(client.logout(), timeoutMs, "logout"); reached = true; }
    catch (e) { console.warn("[wa] logout failed:", e.message); }
    await withTimeout(client.destroy(), 10_000, "destroy").catch(() => {});
    this.client = null;
    this.me = null;
    this._set("not_linked", { qr: null, error: null });
    return reached;
  }

  /** Free the browser without unlinking (idle eviction / server stop). */
  async shutdown({ persist = true } = {}) {
    const client = this.client;
    this._stopping = true;
    this._stopChatSyncLoop();
    if (client) {
      if (persist && this.status === "linked") {
        await withTimeout(Promise.resolve(client.authStrategy?.storeRemoteSession?.()), 30_000, "session save").catch(() => {});
      }
      await withTimeout(client.destroy(), 10_000, "destroy").catch(() => {});
    }
    this.client = null;
    this.qr = null;
    await fs.promises.rm(this.liveProfileDir, { recursive: true, force: true }).catch(() => {});
    this._set(persist ? "disconnected" : "not_linked");
  }

  /* ── chat list sync (WhatsApp Web hydrates chats gradually after connecting) ── */
  async _syncOnce(timeoutMs = 30_000) {
    const rows = await withTimeout(this.client.pupPage.evaluate(readChatsInPage), timeoutMs, "chat list");
    // Previews read like WhatsApp: "@You" / "@Name", never "@<digits>".
    const tagged = rows.filter((r) => r.lastMentions?.length || /@\d{6,}/.test(r.last));
    if (tagged.length) {
      const named = await this.client.pupPage.evaluate(nameMentionsInPage, tagged.map((r) => ({ text: r.last, ids: r.lastMentions })), this.me?.number || null).catch(() => null);
      if (named) tagged.forEach((r, i) => { r.last = named[i].text; });
    }
    this.emit("chats", rows.map((r) => ({
      id: r.id,
      name: r.name,
      isGroup: r.isGroup,
      lastMessage: r.last,
      timestamp: r.t * 1000,
      unread: r.unread,
    })));
    this._lastSyncOk = Date.now();
    return rows.length;
  }

  _startChatSyncLoop() {
    this._stopChatSyncLoop();
    const startedAt = Date.now();
    let prev = -1;
    const tick = async () => {
      if (this.status !== "linked" || !this.client) return this._stopChatSyncLoop();
      if (this._syncing) return;
      this._syncing = true;
      let n = -1;
      try { n = await this._syncOnce(); } catch (e) { console.warn("[wa] chat sync failed:", e.message); }
      finally { this._syncing = false; }
      if ((n > 0 && n === prev) || Date.now() - startedAt > 5 * 60_000) this._stopChatSyncLoop();
      prev = n;
    };
    // First sweep after ~8 s: calling getChats right at "ready" can destabilise a fresh link.
    this._syncLoop = setInterval(tick, 8000);
  }

  _stopChatSyncLoop() {
    if (this._syncLoop) { clearInterval(this._syncLoop); this._syncLoop = null; }
  }

  ensureChatsSynced() {
    if (this.status !== "linked" || !this.client || this._syncing || Date.now() - this._lastSyncOk < 10_000) return;
    this._syncing = true;
    this._syncOnce(20_000).catch((e) => console.warn("[wa] chat sync failed:", e.message)).finally(() => { this._syncing = false; });
  }

  async _onMessage(m) {
    const remote = m.id?.remote;
    let chatId = typeof remote === "string" ? remote : remote?._serialized || (m.fromMe ? m.to : m.from);
    if (!chatId || NOT_A_CHAT.test(chatId)) return; // Status updates and channels are not chats
    let chat;
    try {
      const c = await m.getChat();
      chat = { id: c.id._serialized, name: c.name || c.id.user, isGroup: !!c.isGroup };
    } catch {
      // The library cannot serialise some chats; read the basics directly.
      const info = await this.client?.pupPage?.evaluate(readChatInPage, chatId).catch(() => null);
      chat = { id: chatId, name: info?.name || "", isGroup: info ? info.isGroup : chatId.endsWith("@g.us") };
    }
    chatId = chat.id;
    let fromName = "";
    if (m.fromMe) fromName = this.me?.name || "You";
    else {
      try { const c = await m.getContact(); fromName = c.pushname || c.name || ""; } catch { /* some types have no contact */ }
    }
    if (PHONE_RE.test(fromName)) fromName = ""; // never keep a phone number as a name
    let body = m.body || "";
    let mentionsMe = false;
    const ids = (m.mentionedIds || []).map((x) => (typeof x === "string" ? x : x?._serialized)).filter(Boolean);
    if (body && (ids.length || /@\d{6,}/.test(body))) {
      const named = await this.client?.pupPage?.evaluate(nameMentionsInPage, [{ text: body, ids }], this.me?.number || null).catch(() => null);
      if (named?.[0]) ({ text: body, mentionsMe } = named[0]);
    }
    this.emit("message", {
      id: msgKey(chatId, m.id),
      chatId,
      chatName: chat.name,
      isGroup: chat.isGroup,
      fromName,
      body,
      timestamp: (m.timestamp || 0) * 1000,
      fromMe: !!m.fromMe,
      mentionsMe,
    });
  }

  /** Recent history for one chat (8 s cap so an open thread never hangs). */
  async refreshMessages(chatId, limit = 40) {
    if (this.status !== "linked" || !this.client) return [];
    const page = this.client.pupPage;
    const tag = `[wa] ${String(this.userId).slice(0, 8)}`;
    const work = (async () => {
      const [info, res] = await Promise.all([page.evaluate(readChatInPage, chatId), page.evaluate(readMessagesInPage, chatId, limit, Math.floor((Date.now() - (this.config.retentionHours ?? 24) * 3_600_000) / 1000))]);
      const msgs = res.messages;
      // Diagnostics only: counts, never ids or text.
      console.log(`${tag} chat history: ${res.inMemory} already loaded, ${msgs.length} with text from the last ${this.config.retentionHours ?? 24} h${res.skipped ? `, ${res.skipped} without id/time skipped` : ""}${res.loadError ? `, load-earlier failed: ${res.loadError}` : ""}`);
      const withMentions = msgs.filter((m) => m.mentions?.length || /@\d{6,}/.test(m.body));
      if (withMentions.length) {
        const named = await page.evaluate(nameMentionsInPage, withMentions.map((m) => ({ text: m.body, ids: m.mentions })), this.me?.number || null);
        withMentions.forEach((m, i) => { m.body = named[i].text; m.mentionsMe = named[i].mentionsMe; });
      }
      const chatName = info?.name || "";
      const isGroup = info ? info.isGroup : chatId.endsWith("@g.us");
      return msgs.map((m) => ({
        id: m.stanza ? `${chatId}_${m.stanza}` : m.id, chatId, chatName, isGroup,
        fromName: m.fromMe ? this.me?.name || "You" : PHONE_RE.test(m.notifyName) ? "" : m.notifyName,
        body: m.body, timestamp: m.t * 1000, fromMe: m.fromMe, mentionsMe: !!m.mentionsMe,
      }));
    })();
    return withTimeout(work, 20_000, "fetchMessages").catch((e) => {
      console.warn(`[wa] ${String(this.userId).slice(0, 8)} could not load chat history:`, e.message);
      return [];
    });
  }

  async sendMessage(chatId, text) {
    if (this.status !== "linked" || !this.client) throw new Error("WhatsApp is not connected");
    const sent = await this.client.sendMessage(chatId, text);
    return sent.id._serialized;
  }
}
