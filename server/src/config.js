import dotenv from "dotenv";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

dotenv.config();

const SERVER_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const list = (v) => String(v || "").split(",").map((s) => s.trim()).filter(Boolean);
const unquote = (s) => s.replace(/^["']+|["']+$/g, "").trim();
/** Browsers send Origin as scheme://host[:port], so "https://x.com/", quotes or
 *  stray spaces in CORS_ORIGIN must not silently block the real site. */
export const origins = (v) =>
  list(v).map((s) => {
    const t = unquote(s);
    try { return new URL(t).origin; } catch { return t.replace(/\/+$/, ""); }
  }).filter(Boolean);
const bool = (v, dflt = false) => (v === undefined || v === "" ? dflt : String(v).toLowerCase() === "true");
const num = (v, dflt) => (v === undefined || v === "" || !Number.isFinite(Number(v)) ? dflt : Number(v));

/**
 * FR-21: raw message text is kept 24 h by default. The operator may shorten the
 * window but cannot lengthen it beyond 72 h or switch it off (0 / invalid → 24).
 */
export function clampRetentionHours(raw) {
  const n = Number(raw);
  if (raw === undefined || raw === null || raw === "" || !Number.isFinite(n) || n <= 0) return 24;
  return Math.min(72, Math.max(1, n));
}

export const DEFAULT_MEETING_DOMAINS = [
  "zoom.us",
  "meet.google.com",
  "teams.microsoft.com",
  "teams.live.com",
  "webex.com",
  "whereby.com",
];

export const DEV_ORIGINS = ["http://localhost:8080", "http://localhost:5173", "http://localhost:3000"];

/**
 * Build the configuration from the environment. `overrides` (deep-merged one
 * level) lets tests run the whole server against temp dirs and fakes.
 */
export function loadConfig(overrides = {}, env = process.env) {
  const isProd = env.NODE_ENV === "production";
  const dataDir = path.resolve(env.DATA_DIR || path.join(SERVER_ROOT, "data"));
  const cors = origins(env.CORS_ORIGIN);

  const base = {
    isProd,
    port: num(env.PORT, 4000),
    // Behind nginx in Docker the proxy sits on a private network.
    trustProxy: env.TRUST_PROXY !== undefined ? env.TRUST_PROXY : isProd ? "loopback, linklocal, uniquelocal" : false,

    // NFR-10: required list of allowed origins in production.
    corsOrigins: cors.length ? cors : isProd ? [] : DEV_ORIGINS,
    publicAppUrl: unquote(env.PUBLIC_APP_URL || "").replace(/\/+$/, ""),
    privacyVersion: env.PRIVACY_VERSION || "2026-12",

    dataDir,
    dbFile: env.DB_FILE || path.join(dataDir, "whatsplan.db"),
    // NFR-08: the key lives outside the data volume.
    keyFile: path.resolve(env.WP_KEY_FILE || (isProd ? "/run/whatsplan-keys/data.key" : path.join(SERVER_ROOT, ".keys", "data.key"))),
    dataKey: env.DATA_ENCRYPTION_KEY || "",
    // Live (decrypted) Chromium profiles: never on the data volume.
    waLiveDir: path.resolve(env.WA_LIVE_DIR || path.join(os.tmpdir(), "whatsplan-live")),
    chromiumPath: env.PUPPETEER_EXECUTABLE_PATH || undefined,

    groq: {
      apiKey: env.GROQ_API_KEY || "",
      model: env.GROQ_MODEL || "openai/gpt-oss-20b",
      timeoutMs: 10_000, // FR-14
      dailyLimit: num(env.GROQ_DAILY_LIMIT, 14_400),
    },
    email: {
      apiKey: env.BREVO_API_KEY || "",
      from: env.EMAIL_FROM || "WhatsPlan <noreply@example.com>",
      dailyLimit: num(env.BREVO_DAILY_LIMIT, 300),
    },
    otp: {
      ttlMs: 10 * 60_000, // NFR-07
      maxAttempts: 5,
      maxPerHour: 5,
      // Echo codes to the browser for local testing only — never in production.
      devEcho: !isProd && bool(env.OTP_DEV_ECHO),
    },
    stepUpMs: 5 * 60_000, // FR-10
    session: { idleMs: 24 * 3_600_000, absoluteMs: 14 * 86_400_000 }, // FR-03
    lockout: { maxFailures: 5, lockMs: 15 * 60_000 }, // FR-02
    password: { min: 12, max: 128, hibp: bool(env.HIBP_CHECK) }, // NFR-05
    retentionHours: clampRetentionHours(env.RETENTION_HOURS),
    auditRetentionDays: 180, // NFR-13
    backupRetentionDays: 7, // NFR-17
    backups: bool(env.BACKUPS, true),
    sendLimitPerHour: 20, // NFR-25
    adminEmails: list(env.ADMIN_EMAILS).map((e) => e.toLowerCase()),
    classifyOwn: bool(env.CLASSIFY_OWN),
    // 0 (default) keeps every linked account connected, so the planner keeps
    // collecting while nobody has the site open; set WA_IDLE_MINUTES to free
    // memory on small hosts (links then reconnect on the next visit).
    waIdleMs: num(env.WA_IDLE_MINUTES, 0) * 60_000,
    waRestoreOnBoot: bool(env.WA_RESTORE_ON_BOOT, true),
  };

  const merged = { ...base };
  for (const [k, v] of Object.entries(overrides)) {
    merged[k] = v && typeof v === "object" && !Array.isArray(v) && base[k] && typeof base[k] === "object"
      ? { ...base[k], ...v }
      : v;
  }
  merged.groq.enabled = !!merged.groq.apiKey;
  merged.email.enabled = !!merged.email.apiKey;
  return merged;
}

/** Settings that look wrong but don't stop the start, e.g. CORS_ORIGIN=//x.com,
 *  which blocks every browser request because it can never equal an Origin. */
export function configWarnings(config) {
  const out = [];
  for (const o of config.corsOrigins) {
    if (!/^https?:\/\/[^/\s]+$/.test(o)) out.push(`CORS_ORIGIN entry "${o}" is not a full origin like https://whatsplan.social; browsers from that site will be refused`);
  }
  if (config.publicAppUrl && !/^https?:\/\//.test(config.publicAppUrl)) {
    out.push(`PUBLIC_APP_URL "${config.publicAppUrl}" should start with https:// (it is used in board share links)`);
  }
  return out;
}

/** Problems that must stop a production start (NFR-10). */
export function productionProblems(config) {
  const out = [];
  if (config.isProd && !config.corsOrigins.length) {
    out.push("CORS_ORIGIN must list the allowed website origin(s) in production");
  }
  return out;
}
