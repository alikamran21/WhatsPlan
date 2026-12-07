import argon2 from "argon2";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Password rules (NFR-05) and storage (NFR-06).
 * - 12 to 128 characters, no composition rules (NIST SP 800-63B-4).
 * - Refused when on the bundled breached/common list (plus common variants),
 *   and optionally when Have I Been Pwned's k-anonymity range API knows it
 *   (HIBP_CHECK=true; only the first 5 hex chars of the SHA-1 leave the server;
 *   fails open so an outage never blocks sign-up).
 * - Stored only as Argon2id hashes (RFC 9106; OWASP-recommended parameters).
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));

const BASES = [
  "password", "passw0rd", "p@ssword", "p@ssw0rd", "qwerty", "qwertyuiop", "asdfghjkl", "zxcvbnm",
  "iloveyou", "letmein", "welcome", "admin", "administrator", "football", "baseball", "basketball",
  "cricket", "pakistan", "karachi", "lahore", "islamabad", "rawalpindi", "peshawar", "whatsapp",
  "whatsplan", "monkey", "dragon", "sunshine", "princess", "superman", "batman", "starwars",
  "master", "shadow", "michael", "jennifer", "charlie", "freedom", "trustno1", "abc123", "abcdef",
  "1q2w3e4r", "1qaz2wsx", "zaq12wsx", "qazwsx", "hello", "helloworld", "changeme", "secret",
  "computer", "internet", "samsung", "iphone", "google", "facebook", "instagram", "youtube",
  "default", "login", "flower", "lovely", "loveme", "mustang", "killer", "soccer", "hockey",
  "jordan", "hunter", "thomas", "tigger", "daniel", "andrew", "joshua", "ashley", "jessica",
  "summer", "winter", "spring", "orange", "banana", "chocolate", "pokemon", "naruto",
  "minecraft", "fortnite", "student", "teacher", "university", "college", "bismillah", "allah",
  "muhammad", "mohammad", "ahmed", "hassan", "hussain", "fatima", "ayesha", "zainab", "khan",
  "imran", "babar", "shahid", "india", "london", "america", "whatever", "nothing", "secure",
];
const SUFFIXES = [
  "", "1", "12", "123", "1234", "12345", "123456", "1234567", "12345678", "123456789", "1234567890",
  "!", "1!", "123!", "@123", "@1234", "#123", "786", "007", "000", "111", "999", "01", "69",
  "2019", "2020", "2021", "2022", "2023", "2024", "2025", "2026", "2027",
];

function buildList() {
  const set = new Set();
  try {
    for (const line of fs.readFileSync(path.join(HERE, "common-passwords.txt"), "utf8").split(/\r?\n/)) {
      const s = line.trim();
      if (s && !s.startsWith("#")) set.add(s.toLowerCase());
    }
  } catch { /* bundled file missing — generated variants still apply */ }
  for (const b of BASES) {
    for (const s of SUFFIXES) set.add(b + s);
    set.add(b + b);
  }
  return set;
}

const COMMON = buildList();

/** Exposed for tests: is this password on the bundled list? */
export function isCommonPassword(pw) {
  const s = String(pw).toLowerCase();
  if (COMMON.has(s)) return true;
  if (/^(.)\1+$/.test(s)) return true; // one repeated character
  if (/^(.{1,4})\1{2,}$/.test(s)) return true; // short pattern repeated ("abcabcabcabc")
  return false;
}

async function pwnedCount(pw, fetchImpl) {
  const sha1 = crypto.createHash("sha1").update(pw).digest("hex").toUpperCase();
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 3000);
  try {
    const res = await fetchImpl(`https://api.pwnedpasswords.com/range/${sha1.slice(0, 5)}`, {
      headers: { "Add-Padding": "true" }, signal: ctrl.signal,
    });
    if (!res.ok) return 0;
    const body = await res.text();
    for (const line of body.split("\n")) {
      const [suffix, count] = line.trim().split(":");
      if (suffix === sha1.slice(5)) return Number(count) || 0;
    }
    return 0;
  } catch {
    return 0; // fail open
  } finally {
    clearTimeout(t);
  }
}

/** Returns null when acceptable, else "too_short" | "too_long" | "breached". */
export async function passwordProblem(pw, { min = 12, max = 128, hibp = false, fetchImpl = globalThis.fetch } = {}) {
  if (typeof pw !== "string") return "too_short";
  const len = [...pw].length;
  if (len < min) return "too_short";
  if (len > max) return "too_long";
  if (isCommonPassword(pw)) return "breached";
  if (hibp && (await pwnedCount(pw, fetchImpl)) > 0) return "breached";
  return null;
}

const ARGON = { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 };

export const hashPassword = (pw) => argon2.hash(pw, ARGON);

export async function verifyPassword(hash, pw) {
  try { return await argon2.verify(hash, String(pw ?? "")); } catch { return false; }
}

let dummy = null;
/** Spend the same time as a real check when the email is unknown (FR-02). */
export async function dummyVerify(pw) {
  dummy ??= await argon2.hash(crypto.randomBytes(16).toString("hex"), ARGON);
  await verifyPassword(dummy, pw);
  return false;
}
