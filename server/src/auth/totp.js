import crypto from "node:crypto";

/**
 * TOTP, RFC 6238 (FR-05): HMAC-SHA1, 6 digits, 30-second step.
 * A code is accepted for the current step and one step either side
 * (clock skew); a step that was already used is refused (replay).
 */
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const STEP_MS = 30_000;

export function base32Encode(buf) {
  let bits = 0, value = 0, out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(str) {
  const clean = String(str).toUpperCase().replace(/=+$/, "").replace(/\s+/g, "");
  let bits = 0, value = 0;
  const out = [];
  for (const ch of clean) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) throw new Error("invalid base32");
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

export const generateSecret = () => base32Encode(crypto.randomBytes(20));

export function codeAt(secret, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac("sha1", base32Decode(secret)).update(counter).digest();
  const off = h[h.length - 1] & 15;
  const bin = ((h[off] & 127) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(bin % 1_000_000).padStart(6, "0");
}

/** Returns the matched step, or null. `lastStep` blocks replays. */
export function verifyTotp(secret, code, nowMs, lastStep = null) {
  const c = String(code ?? "").replace(/\s+/g, "");
  if (!/^\d{6}$/.test(c)) return null;
  const now = Math.floor(nowMs / STEP_MS);
  for (const step of [now, now - 1, now + 1]) {
    if (lastStep !== null && lastStep !== undefined && step <= lastStep) continue;
    const expect = codeAt(secret, step);
    if (crypto.timingSafeEqual(Buffer.from(expect), Buffer.from(c))) return step;
  }
  return null;
}

export function otpauthUrl(email, secret) {
  const label = encodeURIComponent(`WhatsPlan:${email}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=WhatsPlan&algorithm=SHA1&digits=6&period=30`;
}

/** Ten single-use recovery codes like "k3vq-9t2m-xa". */
export function generateRecoveryCodes(n = 10) {
  const chars = "abcdefghjkmnpqrstuvwxyz23456789";
  return Array.from({ length: n }, () => {
    const raw = Array.from({ length: 10 }, () => chars[crypto.randomInt(chars.length)]).join("");
    return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8)}`;
  });
}

export const normalizeRecoveryCode = (c) => String(c ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
