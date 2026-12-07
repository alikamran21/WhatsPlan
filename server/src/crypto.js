import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * NFR-08: AES-256-GCM for data at rest. The key comes from DATA_ENCRYPTION_KEY
 * (base64, 32 bytes) or a key file that must sit OUTSIDE the data directory,
 * so a copy of the data volume alone cannot be decrypted.
 */
export function loadDataKey({ dataKey, keyFile, dataDir }) {
  if (dataKey) {
    const key = Buffer.from(dataKey, "base64");
    if (key.length !== 32) throw new Error("DATA_ENCRYPTION_KEY must be 32 bytes, base64-encoded");
    return key;
  }
  const rel = path.relative(path.resolve(dataDir), path.resolve(keyFile));
  if (!rel.startsWith("..") && !path.isAbsolute(rel)) {
    throw new Error(`WP_KEY_FILE (${keyFile}) must not be inside the data directory (${dataDir})`);
  }
  if (!fs.existsSync(keyFile)) {
    fs.mkdirSync(path.dirname(keyFile), { recursive: true, mode: 0o700 });
    fs.writeFileSync(keyFile, crypto.randomBytes(32).toString("base64"), { mode: 0o600, flag: "wx" });
    console.log("[crypto] generated a new data encryption key file");
  }
  const key = Buffer.from(fs.readFileSync(keyFile, "utf8").trim(), "base64");
  if (key.length !== 32) throw new Error("data key file must contain 32 bytes, base64-encoded");
  return key;
}

const MAGIC = Buffer.from("WPE1");

export function createCipher(key) {
  const seal = (plain) => {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv("aes-256-gcm", key, iv);
    const ct = Buffer.concat([c.update(plain), c.final()]);
    return { iv, tag: c.getAuthTag(), ct };
  };
  const open = (iv, tag, ct) => {
    const d = crypto.createDecipheriv("aes-256-gcm", key, iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(ct), d.final()]);
  };

  return {
    /** string → "v1:<base64(iv|tag|ciphertext)>"; null/undefined pass through. */
    encrypt(text) {
      if (text === null || text === undefined) return null;
      const { iv, tag, ct } = seal(Buffer.from(String(text), "utf8"));
      return "v1:" + Buffer.concat([iv, tag, ct]).toString("base64");
    },
    decrypt(value) {
      if (value === null || value === undefined) return null;
      const s = String(value);
      if (!s.startsWith("v1:")) throw new Error("unknown ciphertext format");
      const buf = Buffer.from(s.slice(3), "base64");
      return open(buf.subarray(0, 12), buf.subarray(12, 28), buf.subarray(28)).toString("utf8");
    },
    /** Binary form for files (WhatsApp session archives, backups). */
    encryptBuffer(buf) {
      const { iv, tag, ct } = seal(buf);
      return Buffer.concat([MAGIC, iv, tag, ct]);
    },
    decryptBuffer(buf) {
      if (!buf.subarray(0, 4).equals(MAGIC)) throw new Error("not a WhatsPlan encrypted file");
      return open(buf.subarray(4, 16), buf.subarray(16, 32), buf.subarray(32));
    },
  };
}

export const newId = () => crypto.randomUUID();
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString("base64url");
export const sha256 = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");

export function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
