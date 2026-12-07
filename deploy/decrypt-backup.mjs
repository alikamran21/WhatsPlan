#!/usr/bin/env node
/**
 * Decrypt (and optionally check) a WhatsPlan daily backup — NFR-17 restore drill.
 *
 * Backups are written by the API to $DATA_DIR/backups/whatsplan-<epoch-ms>.db.enc:
 *   "WPE1" | 12-byte IV | 16-byte GCM tag | AES-256-GCM ciphertext of a SQLite file
 * using the data key (WP_KEY_FILE or DATA_ENCRYPTION_KEY, 32 bytes base64).
 * Backups never contain message text (FR-21), so a restore only loses the raw
 * messages of the last <= 24 h; planner items, boards and accounts come back.
 *
 * Usage (Node >= 22.13):
 *   node decrypt-backup.mjs --key /run/whatsplan-keys/data.key IN.db.enc OUT.db [--check]
 *   DATA_ENCRYPTION_KEY=... node decrypt-backup.mjs IN.db.enc OUT.db --check
 *
 * --check opens the result read-only and prints PRAGMA integrity_check plus
 * row counts per table (and confirms the messages table is empty).
 */
import crypto from "node:crypto";
import fs from "node:fs";

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  if (i < 0) return null;
  const [, v] = args.splice(i, 2);
  return v;
};
const check = args.includes("--check");
if (check) args.splice(args.indexOf("--check"), 1);
const keyFile = flag("--key");
const [input, output] = args;

if (!input || !output) {
  console.error("usage: decrypt-backup.mjs [--key KEYFILE] IN.db.enc OUT.db [--check]");
  process.exit(2);
}

const keyB64 = keyFile ? fs.readFileSync(keyFile, "utf8").trim() : process.env.DATA_ENCRYPTION_KEY || "";
const key = Buffer.from(keyB64, "base64");
if (key.length !== 32) {
  console.error("the data key must be 32 bytes, base64-encoded (--key FILE or DATA_ENCRYPTION_KEY)");
  process.exit(2);
}

const buf = fs.readFileSync(input);
if (!buf.subarray(0, 4).equals(Buffer.from("WPE1"))) {
  console.error(`${input} is not a WhatsPlan encrypted file`);
  process.exit(1);
}
let plain;
try {
  const d = crypto.createDecipheriv("aes-256-gcm", key, buf.subarray(4, 16));
  d.setAuthTag(buf.subarray(16, 32));
  plain = Buffer.concat([d.update(buf.subarray(32)), d.final()]);
} catch {
  console.error("decryption failed: wrong key, or the file is damaged");
  process.exit(1);
}
fs.writeFileSync(output, plain, { mode: 0o600, flag: "wx" });
console.log(`decrypted ${input} -> ${output} (${plain.length} bytes)`);

if (check) {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(output, { readOnly: true });
  const ok = db.prepare("PRAGMA integrity_check").get();
  console.log("integrity_check:", Object.values(ok)[0]);
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all();
  for (const { name } of tables) {
    const { n } = db.prepare(`SELECT COUNT(*) AS n FROM "${name.replace(/"/g, '""')}"`).get();
    console.log(`  ${name.padEnd(16)} ${n}`);
  }
  const msgs = tables.some((t) => t.name === "messages") ? db.prepare("SELECT COUNT(*) AS n FROM messages").get().n : 0;
  console.log(msgs === 0 ? "OK: backup holds no message text" : `WARNING: backup holds ${msgs} messages`);
  db.close();
}
