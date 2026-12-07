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
      puppeteer: {
        headless: true,
        executablePath: this.config.chromiumPath,
        protocolTimeout: 120_000,
        // NFR-14: no --no-sandbox — Chromium keeps its sandbox and runs as a non-root user.
        args: ["--disable-gpu", "--disable-extensions", "--no-first-run", "--disable-background-timer-throttling", "--disable-renderer-backgrounding"],
      },
    });
    this.client = client;

    client.on("qr", async (qr) => {
      // A restore that asks for a QR means the stored session is no longer valid.
      try { this.qr = await qrcode.toDataURL(qr); } catch { this.qr = null; }
      this._set("waiting_for_scan"); // the QR itself is never logged (FR-06)
    });
    client.on("authenticated", () => { if (this.status === "waiting_for_scan") this._set("starting", { qr: null }); });
    client.on("ready", () => {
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
      console.warn("[wa] could not start WhatsApp Web:", e.message);
      this.emit("error", e);
      if (this.client === client) {
        this.client = null;
        this._set("disconnected", { qr: null, error: "WhatsApp could not start — try again shortly" });
      }
      client.destroy().catch(() => {});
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
    const chats = await withTimeout(this.client.getChats(), timeoutMs, "getChats");
    this.emit("chats", chats.map((c) => ({
      id: c.id._serialized,
      name: c.name || c.id.user,
      isGroup: !!c.isGroup,
      lastMessage: c.lastMessage?.body || "",
      timestamp: (c.timestamp || 0) * 1000,
      unread: c.unreadCount || 0,
    })));
    this._lastSyncOk = Date.now();
    return chats.length;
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
    const chat = await m.getChat();
    let fromName = "";
    if (m.fromMe) fromName = this.me?.name || "You";
    else {
      try { const c = await m.getContact(); fromName = c.pushname || c.name || ""; } catch { /* some types have no contact */ }
    }
    if (PHONE_RE.test(fromName)) fromName = ""; // never keep a phone number as a name
    this.emit("message", {
      id: m.id._serialized,
      chatId: chat.id._serialized,
      chatName: chat.name || chat.id.user,
      isGroup: !!chat.isGroup,
      fromName,
      body: m.body || "",
      timestamp: (m.timestamp || 0) * 1000,
      fromMe: !!m.fromMe,
    });
  }

  /** Recent history for one chat (8 s cap so an open thread never hangs). */
  async refreshMessages(chatId, limit = 40) {
    if (this.status !== "linked" || !this.client) return [];
    const work = (async () => {
      const chat = await this.client.getChatById(chatId);
      const msgs = await chat.fetchMessages({ limit });
      return msgs.map((m) => {
        const n = m._data?.notifyName || "";
        return {
          id: m.id._serialized, chatId, chatName: chat.name || chat.id.user, isGroup: !!chat.isGroup,
          fromName: m.fromMe ? this.me?.name || "You" : PHONE_RE.test(n) ? "" : n,
          body: m.body || "", timestamp: (m.timestamp || 0) * 1000, fromMe: !!m.fromMe,
        };
      });
    })();
    return withTimeout(work, 8000, "fetchMessages").catch(() => []);
  }

  async sendMessage(chatId, text) {
    if (this.status !== "linked" || !this.client) throw new Error("WhatsApp is not connected");
    const sent = await this.client.sendMessage(chatId, text);
    return sent.id._serialized;
  }
}
