# WhatsPlan 2.0 — API contract

This is the contract between the server (`server/`), the web app (`src/`) and the
Chrome extension (`extension/`). Requirement IDs (FR-xx, NFR-xx) refer to the
WhatsPlan 2.0 SRS. If the contract has to change, change this file in the same
commit as the code.

## Conventions

- Base path `/api`, JSON in and out, same origin as the website in production
  (nginx routes `/api/*` and `/socket.io/*` to the API container).
- **Web auth:** HttpOnly, Secure, SameSite=Lax cookie `wp_session` (set by the
  server; the browser never sees the token). Requests use `credentials: "include"`.
- **Extension auth:** `Authorization: Bearer <token>` (token returned once by
  `POST /api/auth/login` with `client: "extension"`).
- **Errors:** `{ "error": "<human message>", "code": "<CODE>", ...extra }`.

| HTTP | code | meaning |
|---|---|---|
| 400 | `VALIDATION` | bad input; `field` and `reason` say which and why |
| 400 | `UNKNOWN_FIELD` | a write carried a field not on the allowlist (NFR-10); `field` names it |
| 400 | `INVALID_CODE` / `CODE_EXPIRED` | one-time code wrong / older than 10 min |
| 401 | `UNAUTHENTICATED` | no session, or it expired / was ended (FR-03, FR-04) |
| 401 | `INVALID_CREDENTIALS` | "Email or password is incorrect" — also used while locked (FR-02) |
| 403 | `STEP_UP_REQUIRED` | needs a step-up check in the last 5 minutes (FR-10) |
| 403 | `PRIVACY_REQUIRED` | privacy notice not accepted yet (NFR-23) |
| 403 | `READ_ONLY` | sending refused: read-only mode is on (FR-08) |
| 403 | `ADMIN_FORBIDDEN` | admin session tried to reach user content (FR-27); logged |
| 403 | `TOTP_SETUP_REQUIRED` | admin must set up the authenticator first (FR-05) |
| 403 | `FORBIDDEN` | anything else not allowed (bad origin, shared board write) |
| 404 | `NOT_FOUND` | no such record **for this account** (never reveals other accounts) |
| 409 | `WA_NOT_LINKED` | WhatsApp action needs a linked account |
| 429 | `RATE_LIMITED` / `TOO_MANY_ATTEMPTS` | code/send limits (NFR-07, NFR-25) |

- **Local development only:** with `OTP_DEV_ECHO=true` and `NODE_ENV` not
  `production`, the endpoints that email a code (`signup`, `resend`, `login`
  → `verificationRequired`, `stepup/request`) also return `devCode`.
  Production never does.
- Timestamps are epoch milliseconds (numbers). Free-text dates from the
  classifier (`datetime`, `due`) are ISO-8601 strings or `""`.

## Objects

```ts
type User = {
  id: string; email: string; role: "user" | "admin";
  totpEnabled: boolean; privacyAcceptedAt: number | null; createdAt: number;
};

type WhatsAppState = {
  status: "not_linked" | "starting" | "waiting_for_scan" | "linked" | "reconnecting" | "disconnected";
  qr: string | null;          // PNG data URL; ONLY sent to the session that requested the link (FR-06)
  readOnly: boolean;          // true for every new link (FR-08)
  me: { name: string | null; number: string | null } | null;  // shown after linking so the user can confirm
  error: string | null;       // e.g. "QR code expired 5 times — try again later"
};

type Chat = {
  id: string; name: string; isGroup: boolean;
  lastMessage: string | null;  // null once purged (FR-21)
  timestamp: number; unread: number;
  aiEnabled: boolean;          // false by default (FR-09)
};

type Message = { id: string; chatId: string; fromName: string; body: string; timestamp: number; fromMe: boolean };

type ItemBase = {
  id: string; type: "meeting" | "task" | "announcement";
  chatId: string; chatName: string; author: string; messageId: string | null;
  source: "ai" | "keyword";   // "keyword" → UI shows the label "keyword match" (FR-14)
  confidence: number; incomplete: boolean; pinned: boolean; done: boolean;
  createdAt: number; updatedAt: number;
};
type Meeting = ItemBase & { title: string; datetime: string; location: string;
  link: string; linkApproved: boolean };   // FR-18: clickable only if linkApproved
type Task = ItemBase & { description: string; assignee: string; due: string; priority: "low" | "medium" | "high" };
type Announcement = ItemBase & { text: string };

type Board = {
  id: string; name: string;
  type: "kanban" | "table" | "roadmap" | "calendar" | "checklist" | "notes";
  createdAt: number; updatedAt: number;
  // layout data, by type (same shapes the prototype used):
  columns?: any[]; rows?: any[]; lanes?: any[]; events?: any[]; items?: any[]; notes?: any[];
  share: { active: boolean; createdAt: number | null };
};

type Session = { id: string; kind: "web" | "extension"; ip: string; userAgent: string;
  createdAt: number; lastSeenAt: number; current: boolean };

type AuditEvent = { id: string; type: string; at: number; ip: string; userAgent: string; detail: string | null };

type Reminder = { id: string; text: string; at: number; fired: boolean; createdAt: number };
```

Audit event `type` values: `account_created`, `signin_success`, `signin_failure`,
`account_locked`, `signout`, `session_ended`, `code_requested`, `stepup_passed`,
`privacy_accepted`, `whatsapp_linked`, `whatsapp_unlinked`, `read_only_changed`,
`ai_reading_on`, `ai_reading_off`, `totp_enabled`, `totp_disabled`,
`recovery_code_used`, `board_shared`, `board_unshared`, `data_exported`,
`account_deleted`, `admin_access_denied`, `meeting_domains_changed`.
Entries never contain message text, codes or passwords (FR-24).

## Public (no session)

| Method & path | Body | Response |
|---|---|---|
| `GET /health` | | `{ ok: true }` |
| `GET /api/public/boards/:token` | | read-only `Board` without `share`, or 404 (FR-20). Never includes source messages. |
| `POST/PUT/PATCH/DELETE /api/public/boards/:token` | | always `403 FORBIDDEN` |

## Accounts and sessions (FR-01 – FR-05)

| Method & path | Body | Response |
|---|---|---|
| `POST /api/auth/signup` | `{ email, password, acceptPrivacy: true, privacyVersion }` | `202 { ok: true, next: "verify" }` — identical whether or not the email exists (an existing owner gets a notice email instead of a code). `400 VALIDATION` with `field:"password"`, `reason: "too_short" \| "too_long" \| "breached"` (NFR-05). |
| `POST /api/auth/verify-email` | `{ email, code, password }` | `200 { user }` + session cookie. The password must match the account's current one (a later sign-up for a still-pending address replaces it), checked before the code so a wrong password never uses up the code; a mismatch gives the same `INVALID_CODE`. `INVALID_CODE`, `CODE_EXPIRED`, `TOO_MANY_ATTEMPTS` (5 wrong codes → code cancelled). After `login` returns `verificationRequired`, send the password the user just typed. |
| `POST /api/auth/resend` | `{ email }` | `202 { ok: true }` always (max 5 codes/hour/account, silently enforced). |
| `POST /api/auth/login` | `{ email, password, totp?, recoveryCode?, client?: "web" \| "extension" }` | web: `200 { user }` + cookie. extension: `200 { user, token }`. `200 { totpRequired: true }` when the password is right but a TOTP/recovery code is needed. `200 { verificationRequired: true }` for an unverified account (a new code is sent). `401 INVALID_CREDENTIALS` otherwise (also while locked — FR-02). |
| `POST /api/auth/logout` | | `{ ok: true }`, cookie cleared |
| `GET /api/auth/me` | | `{ user }` or 401 |
| `GET /api/sessions` | | `Session[]` (FR-04) |
| `DELETE /api/sessions/:id` | | `{ ok: true }`; its sockets are closed within 5 s |
| `POST /api/sessions/revoke-others` | | `{ ok: true, revoked: n }` |
| `POST /api/totp/setup` | | `{ secret, otpauthUrl, qr }` (pending until enabled) |
| `POST /api/totp/enable` | `{ code }` | `{ recoveryCodes: string[10] }` — shown once. 5 wrong codes in 15 min → `429 TOO_MANY_ATTEMPTS` until the window passes |
| `POST /api/totp/disable` | | step-up required; not allowed for admins → `{ ok: true }` |
| `POST /api/me/privacy` | `{ version }` | `{ privacyAcceptedAt }` (NFR-23) |

Session rules (FR-03): idle 24 h, absolute 14 days, or sign-out — whichever first.
Lockout (FR-02): 5 consecutive failures → refused for 15 min, owner emailed, `account_locked` logged.

## Step-up check (FR-10)

| Method & path | Body | Response |
|---|---|---|
| `GET /api/stepup` | | `{ active, expiresAt, methods: ("email" \| "totp")[] }` |
| `POST /api/stepup/request` | | emails a code: `202 { ok: true, sentTo: "a•••@example.com" }`; `429 RATE_LIMITED` |
| `POST /api/stepup/verify` | `{ code }` or `{ totp }` | `{ active: true, expiresAt }` — valid 5 minutes for this session. Email codes follow NFR-07; authenticator codes: 5 wrong in 15 min (shared with `/totp/enable`) → `429 TOO_MANY_ATTEMPTS` |

Needs step-up: turning AI reading **on**, turning read-only **off**, data export,
account deletion, disabling TOTP.

## WhatsApp link (FR-06 – FR-08, NFR-23, NFR-25)

| Method & path | Body | Response |
|---|---|---|
| `GET /api/whatsapp` | | `WhatsAppState` (qr only for the requesting session) |
| `POST /api/whatsapp/link` | | `403 PRIVACY_REQUIRED` until accepted; else starts linking → `WhatsAppState` |
| `POST /api/whatsapp/unlink` | | `{ ok: true, phoneCleanup: boolean }` — `phoneCleanup: true` means WhatsApp could not be reached: files are deleted, user must remove the device on the phone |
| `PUT /api/whatsapp/read-only` | `{ readOnly: boolean }` | `false` needs step-up → `WhatsAppState` |

## Chats (FR-09, FR-11)

| Method & path | Body | Response |
|---|---|---|
| `GET /api/chats` | | `Chat[]` |
| `PATCH /api/chats/:id` | `{ aiEnabled: boolean }` | on → step-up required; → `Chat` |
| `GET /api/chats/:id/messages` | | `Message[]` (oldest first; only messages still inside the retention window) |
| `POST /api/chats/:id/messages` | `{ text }` | `403 READ_ONLY`, `429 RATE_LIMITED` (20/hour), else `{ id }` |

## Planner (FR-12 – FR-18)

| Method & path | Body | Response |
|---|---|---|
| `GET /api/meetings` · `/api/tasks` · `/api/announcements` | | item arrays, newest first |
| `PATCH /api/meetings/:id` | any of `title, datetime, location, link, done, pinned, incomplete` | `Meeting` |
| `PATCH /api/tasks/:id` | any of `description, assignee, due, priority, done, pinned, incomplete` | `Task` |
| `PATCH /api/announcements/:id` | any of `text, pinned, done` | `Announcement` |
| `DELETE /api/{meetings,tasks,announcements}/:id` | | `{ ok: true }` |
| `GET /api/items/:type/:id/source` | | `{ chatName, author, text: string \| null, purged: boolean, receivedAt }` (FR-17) |
| `GET /api/meeting-domains` | | `{ domains: string[] }` |
| `POST /api/classify` | `{ text }` | `{ classification }` — sorter tester, stores nothing |

## Boards (FR-19, FR-20)

| Method & path | Body | Response |
|---|---|---|
| `GET /api/boards` | | `Board[]` |
| `PUT /api/boards/:id` | `{ name, type, createdAt?, columns?, rows?, lanes?, events?, items?, notes? }` (≤ 256 KB) | `Board` |
| `DELETE /api/boards/:id` | | `{ ok: true }` |
| `POST /api/boards/:id/share` | | `{ token, url, createdAt }` — new link replaces any old one (≥128-bit token) |
| `DELETE /api/boards/:id/share` | | `{ ok: true }` — link 404s from then on |

## Preferences, gamification, reminders (FR-26)

| Method & path | Body | Response |
|---|---|---|
| `GET /api/state/:key` | | doc or `null`. Keys: `gamification`, `preferences` only |
| `PUT /api/state/gamification` | `{ earned, streak, completed }` | doc |
| `PUT /api/state/preferences` | any of `density, reduceMotion, sound, notifications, companionEnabled, companionCorner` | doc — one visual style only (no theme fields, product decision 2026-12-08) |
| `GET /api/reminders` | | `Reminder[]` |
| `POST /api/reminders` | `{ text, at }` | `Reminder` |
| `DELETE /api/reminders/:id` | | `{ ok: true }` |
| `POST /api/cat/chat` | `{ messages: {role, text}[] }` | `{ reply, reminder: { text, when } \| null }` — `when` is `"HH:MM"` or `"+30m"`; the client turns it into `at` and calls `POST /api/reminders`. Only the companion conversation is sent to the AI service. |

## Your data and security log (FR-22 – FR-24)

| Method & path | Body | Response |
|---|---|---|
| `GET /api/me/audit?limit=&before=` | | `AuditEvent[]` for this account, newest first |
| `GET /api/me/export` | | step-up required → JSON download (profile, chat settings, messages still stored, planner items, boards, reminders, preferences, audit events) |
| `POST /api/me/delete` | `{ confirm: "DELETE" }` | step-up required → unlink, end all sessions, erase data → `{ ok: true }` |

## Administrator (FR-27, UC-09)

Admin = an account whose email is in `ADMIN_EMAILS`, with TOTP enabled
(`403 TOTP_SETUP_REQUIRED` otherwise). Admin sessions get `403 ADMIN_FORBIDDEN`
(logged) on every chat, message, planner, board, reminder and WhatsApp route.

| Method & path | Body | Response |
|---|---|---|
| `GET /api/admin/health` | | `{ uptimeSec, accounts, whatsapp: { activeLinks, reconnecting }, classifier: { mode: "ai" \| "keyword", model }, errors: { classifier, email, whatsapp, api }, quota: { ai: { today, lastMinute, dailyLimit }, email: { today, dailyLimit } } }` |
| `GET /api/admin/events?type=&since=&limit=` | | `{ id, accountId, type, at, ip, userAgent }[]` — no content, no emails |
| `GET /api/admin/meeting-domains` | | `{ domains }` |
| `PUT /api/admin/meeting-domains` | `{ domains: string[] }` | `{ domains }` (logged) |

## Socket.IO (path `/socket.io`)

Web clients connect with `withCredentials: true` (cookie auth). Each socket joins
`user:<id>` and `session:<id>`; nothing is ever broadcast across accounts.

| Event (server → client) | Payload |
|---|---|
| `wa:state` | `WhatsAppState` (qr only on the requesting session's sockets) |
| `chat` | `Chat` (upsert) |
| `message` | `Message` |
| `item` | `{ type: "meeting" \| "task" \| "announcement", item }` |
| `purged` | `{ count }` |
| `reminder` | `Reminder` (fired) |
| `session:ended` | `{}` — then the server disconnects the socket |
