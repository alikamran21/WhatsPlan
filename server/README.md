# WhatsPlan API (version 2.0)

Node.js + Express + Socket.IO back end for WhatsPlan. It links each account's
WhatsApp through the Linked Devices QR flow (whatsapp-web.js), classifies
messages from the chats a user has opted in, and serves the planner, boards,
security log and admin view. The full HTTP/Socket contract is in
[`docs/API.md`](../docs/API.md); requirement IDs (FR-xx, NFR-xx) refer to the
WhatsPlan 2.0 SRS.

## Run it

```bash
cd server
cp .env.example .env          # then edit; see "Configuration"
npm install                   # PUPPETEER_SKIP_DOWNLOAD=true if you use a system Chromium
npm run dev                   # or: npm start
npm test                      # 49 tests, no network, no Chromium
npm run test:coverage         # fails under 70 % lines on the security modules (NFR-21)
```

Requires **Node 22.13+** (uses the built-in `node:sqlite`). For local
development with no email provider, set `OTP_DEV_ECHO=true` and leave
`NODE_ENV` unset: sign-up and verification codes are returned in the API
response instead of being emailed.

## What changed from the hackathon prototype

| Prototype | 2.0 |
|---|---|
| Random id in `localStorage` (`X-WP-Session`) | Email + password accounts (Argon2id), email-verified, server-side sessions in an HttpOnly cookie, 5-failure lockout, optional TOTP (required for admins) |
| OTP from `Math.random()`, stored in plain text | `crypto.randomInt`, scrypt-hashed, 10 min, 5 tries, 5 requests/hour |
| One JSON file | SQLite (WAL, `synchronous=FULL`), every query scoped by account; message text, chat previews and TOTP secrets AES-256-GCM encrypted |
| Plain LocalAuth folder on the volume | RemoteAuth with an encrypted archive store; the live profile only exists in `WA_LIVE_DIR` while running |
| Sending allowed unless `READ_ONLY=true` | Read-only per link by default; turning it off needs a step-up; max 20 sends/hour |
| `--no-sandbox` Chromium | Sandbox on (run as non-root — see the Dockerfile) |
| Server-wide `WATCH_CHATS` | Per-chat AI reading switch, off by default, step-up to turn on |
| Loose JSON parsing of the model reply | Message passed as quoted data in a fixed prompt; strict schema; 10 s timeout; keyword fallback |
| Purge could be disabled (`RETENTION_HOURS=0`) | 24 h default, max 72 h, cannot be turned off |
| No audit, export or deletion | Append-only audit log (180 days), JSON export, full account deletion, admin health view |
| `CORS_ORIGIN` empty = any origin | Allowlist required in production; Origin check on writes; unknown fields → 400 |

## Layout

```
src/
  index.js            boot, config checks, graceful shutdown
  app.js              wires everything (used by tests too)
  config.js           env → config (retention clamp, defaults)
  clock.js            injectable time (tests)
  crypto.js           AES-256-GCM, key loading, tokens
  audit.js            append-only audit log (FR-24)
  stats.js            counters for the admin health view (FR-27)
  email.js            Brevo + email templates
  jobs.js             retention, audit expiry, backups, reminders, idle WhatsApp eviction
  realtime.js         Socket.IO auth + per-account rooms
  auth/               passwords, one-time codes, TOTP, sessions, accounts
  http/               errors, middleware (origin, auth, step-up, allowlists), routes/
  data/               SQLite schema, planner items, boards, preferences, reminders, meeting domains
  ai/                 Groq classifier, keyword classifier, Pixel Cat companion
  whatsapp/           per-account service, manager, ingest pipeline, encrypted session store
test/                 node:test suites (fake clock, fake mailer, fake Groq, fake WhatsApp)
```

## Configuration

See [`.env.example`](.env.example) for every variable. The important ones:

| Variable | Default | Notes |
|---|---|---|
| `NODE_ENV` | — | `production` = Secure cookies, `CORS_ORIGIN` required, dev echo disabled |
| `CORS_ORIGIN` | dev: localhost:8080/5173/3000 | comma-separated website origins |
| `PUBLIC_APP_URL` | first `CORS_ORIGIN` | base for shared-board links |
| `DATA_DIR` | `server/data` | SQLite, encrypted session archives, backups |
| `WP_KEY_FILE` / `DATA_ENCRYPTION_KEY` | `/run/whatsplan-keys/data.key` (prod) | must be outside `DATA_DIR`; auto-created |
| `WA_LIVE_DIR` | `<tmp>/whatsplan-live` | decrypted Chromium profiles while running; not the data volume |
| `RETENTION_HOURS` | 24 | clamped to 1–72 |
| `WA_IDLE_MINUTES` | 0 | 0 = keep linked accounts connected (planner keeps collecting); >0 frees memory after that many idle minutes |
| `WA_RESTORE_ON_BOOT` | true | reconnect stored links when the server starts |
| `ADMIN_EMAILS` | — | admin accounts (TOTP required) |
| `GROQ_API_KEY`, `GROQ_MODEL` | —, openai/gpt-oss-20b | blank = keyword classifier |
| `BREVO_API_KEY`, `EMAIL_FROM` | — | codes and security notices |
| `HIBP_CHECK` | false | k-anonymity breached-password check |
| `PRIVACY_VERSION` | 2026-12 | bump to require re-acceptance before linking |
| `TZ` | system | timezone for resolving "tomorrow 5pm" in the keyword classifier |

## WhatsApp link lifecycle

- `POST /api/whatsapp/link` starts a headless Chromium for the account. The
  QR code is pushed only to the browser session that asked for it.
- After the scan, RemoteAuth archives the profile (first save after ~60 s,
  then every 5 min) through `EncryptedSessionStore` into
  `DATA_DIR/wa-sessions/RemoteAuth-<id>.zip.enc`.
- Services are started **lazily**: after a server restart, an account's link
  is restored from the encrypted archive (no new scan) the first time its
  browser connects or calls `GET /api/whatsapp`. Accounts with no open socket
  for 30 minutes have their browser shut down (the link stays).
- Unlinking signs the device out, then always deletes the archive, the live
  profile, chats and messages. If WhatsApp can't be reached the response says
  `phoneCleanup: true` and the user is asked to remove the device on the phone.
- Note: a link that is less than ~60 s old has not been archived yet; if the
  server restarts in that window the user has to scan again.
