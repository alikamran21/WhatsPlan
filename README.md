# WhatsPlan 2.0

**A security-focused assistant that turns the WhatsApp chats you choose into one planner.**

Group chats move fast. A meeting link posted at 9:04 is forty messages deep by 9:20, and nobody
scrolls back two hundred messages for Tuesday's holiday notice. WhatsPlan reads only the chats you
switch on, picks out **meetings, tasks and announcements**, and gathers them in a single planner,
with boards, reminders and a Pixel Cat companion.

To do that it has to hold a live link to your WhatsApp account and see other people's messages.
Version 2.0 is built around that risk. The requirements are in the WhatsPlan 2.0 SRS (CS325,
Fall 2026); IDs like FR-09 or NFR-08 refer to it.

```
"standup on Zoom tmrw 9am zoom.us/j/9284…"   →  MEETING  · tomorrow 09:00 · link (approved domain)
"@sara can you finish the API docs by Friday" →  TASK     · Sara · due Friday
"office closed Friday, public holiday"        →  NOTICE   · from "Ops team" · Ali
"lmaooo ok see you there"                     →  chatter  · not stored as an item
```

## Security model, in brief

| Area | What v2.0 does |
|---|---|
| Accounts | Email + password accounts (Argon2id, 12–128 chars, breached-password list), email-verified, server-side sessions in an HttpOnly cookie, lockout after 5 failures, optional authenticator app (required for admins). |
| Consent | Every chat starts with **AI reading off**. Turning it on needs a fresh step-up code (valid 5 minutes); turning it off takes effect within seconds. |
| WhatsApp link | Linked Devices QR, delivered only to the session that asked for it. **Read-only by default**; sending needs a step-up and is capped at 20/hour. Unlink signs the device out and deletes its session files. |
| Data at rest | SQLite; message text, chat previews, TOTP secrets, WhatsApp session archives and backups are AES-256-GCM encrypted. The key sits on a separate volume. |
| Retention | Raw message text is deleted 24 h after it arrives (can be lowered, never switched off). Planner items stay. |
| AI | Only opted-in chats go to Groq, and only text, time, sender display name and chat name (no phone numbers). The message is quoted data in a fixed prompt; replies must match a strict schema or the keyword classifier is used. Unknown meeting links are never clickable. |
| Accountability | Append-only security log the user can read; JSON export; full account deletion; admin health view with no access to user content. |
| Platform | Non-root containers, Chromium sandbox on, TLS 1.2+ with HSTS, CORS allowlist, secret scanning and tests in CI before every deploy. |

The data inventory is in [docs/DATA-INVENTORY.md](docs/DATA-INVENTORY.md).

## Quick start (Docker)

```bash
git clone https://github.com/alikamran21/WhatsPlan.git && cd WhatsPlan
docker compose up -d --build
```

Open **http://localhost:8090**. That's the only published port, bound to 127.0.0.1.

- **Without API keys** it still runs. Classification uses the keyword classifier, but email
  codes can't be delivered, so for a local trial run the server outside Docker with
  `OTP_DEV_ECHO=true` (below).
- **For real use**, copy `server/.env.example` to `server/.env` and fill in `BREVO_API_KEY`,
  `EMAIL_FROM`, `GROQ_API_KEY`, `CORS_ORIGIN`/`PUBLIC_APP_URL` (your https origin) and
  `ADMIN_EMAILS`, then run `docker compose up -d`.
- **Production with TLS:** put the host nginx in front (`deploy/nginx/host-tls.conf`), or let
  the proxy container terminate TLS:
  `WP_DOMAIN=example.org docker compose -f docker-compose.yml -f docker-compose.tls.yml up -d --build`.
  See [DOCKER.md](DOCKER.md).

## Local development

Requires Node **22.13+** (the API uses the built-in `node:sqlite`).

```bash
# API → http://localhost:4000
cd server
cp .env.example .env        # for local dev: NODE_ENV= (empty), OTP_DEV_ECHO=true, CORS_ORIGIN=
npm install                 # PUPPETEER_SKIP_DOWNLOAD=true if you use a system Chromium
npm run dev
npm test                    # no network, no Chromium

# Website → http://localhost:8080 (second terminal, repo root)
npm install
npm run dev                 # Vite proxies /api and /socket.io to :4000, so the app is same-origin
```

Linking WhatsApp locally needs Chromium: puppeteer downloads one on `npm install` unless you skip it
and set `PUPPETEER_EXECUTABLE_PATH`. Every server variable is documented in
[server/.env.example](server/.env.example) and [server/README.md](server/README.md).

## Architecture (4+1 summary)

```
 browser / Chrome extension
        │ HTTPS (TLS 1.2+, HSTS)
 ┌──────▼──────┐      host nginx (or the proxy container with docker-compose.tls.yml)
 │    proxy    │  nginx: /api + /socket.io → api,  everything else → web   (127.0.0.1:8090)
 └──┬───────┬──┘
    │       │
┌───▼───┐ ┌─▼──────────────────────────────────────────────────────────┐
│  web  │ │ api  Express + Socket.IO, Node 22, non-root                 │
│ SSR   │ │  auth & access ─ sessions, TOTP, step-up, lockout, origin  │
└───────┘ │  planner / boards / reminders / audit (SQLite, encrypted)  │
          │  WhatsApp bridge ─ one sandboxed Chromium per linked account│──► WhatsApp Web
          │  classifier ─ Groq → strict schema → keyword fallback       │──► Groq
          │  email adapter                                              │──► Brevo
          │  jobs ─ hourly purge, daily audit expiry + encrypted backup │
          └─────────────────────────────────────────────────────────────┘
             volumes: wa-data (/app/data)   wa-keys (/run/whatsplan-keys, separate)
```

- **Use case view:** 10 use cases (UC-01 to UC-10): create an account, sign in, link WhatsApp,
  turn on AI reading, review planner items, organise boards, export or delete data, manage
  sessions, monitor health, get a reminder.
- **Logical view:** every record belongs to one account and every query is scoped to it (NFR-09).
- **Process view:** classification runs per message, re-checking the chat's AI switch right
  before each AI call.
- **Development view:** `src/` (web), `server/src/{auth,http,data,ai,whatsapp}`, and
  `extension/` (MV3 popup with its own sign-in).
- **Physical view:** one Ubuntu VM with Docker; only the proxy is reachable, behind TLS.

## Repository

| Path | What |
|---|---|
| `src/` | Website (React 19, TanStack Start, Tailwind v4). One Nothing-style visual design: [docs/design/DESIGN.md](docs/design/DESIGN.md) |
| `server/` | API ([server/README.md](server/README.md)) and its tests |
| `extension/` | Chrome extension (MV3): planner popup with its own sign-in and revocable token |
| `deploy/` | nginx configs, Chromium seccomp profile, v2.0 volume migration, backup decrypt tool |
| `docs/API.md` | HTTP + Socket.IO contract |
| `docs/OPERATIONS.md` | Monitoring, backups and restore drill, keys, admins, load and usability tests |
| `docs/DATA-INVENTORY.md` | What is stored, where, for how long, and who sees it |
| `docs/CHANGE-LOG.md` | Requirement change requests (SRS 8.3) |
| `.github/workflows/ci.yml` | Secret scan, tests with a coverage gate, build, then deploy |

## Scope

Out of scope for v2.0 (SRS 1.3): bulk or marketing messages, a native mobile app, other messengers,
call history (WhatsApp Web doesn't expose it, so the prototype's Calls tab is gone), the paid
WhatsApp Business Platform, and training AI models on user data.

WhatsPlan connects through WhatsApp Web as an ordinary linked device. That is unofficial access
(SRS constraint C-1), which is why the link is read-only by default and never sends in bulk.

History: [PROJECT.md](PROJECT.md). Built by Fatima Rehman and Ali Kamran. The hackathon prototype
placed 4th at the KrackedDevs Vibeathon (June 2026).
