# WhatsPlan 2.0 — data inventory (NFR-24)

Every item of data WhatsPlan 2.0 stores: why, where, how it is protected, how long it is kept,
who can see it, and which third party (if any) receives it. It is the pre-release checklist
behind NFR-24 (Prevention of Electronic Crimes Act 2016; GDPR data minimisation and storage
limitation, applied to all users). **Before each release the whole team reviews this file and
signs at the bottom.** If a release adds, moves or keeps data for longer, update this file in the
same pull request.

Storage locations:

- **DB**: the SQLite database `whatsplan.db` on the `wa-data` volume (`/app/data`).
- **Key**: the AES-256-GCM data key on the separate `wa-keys` volume (`/run/whatsplan-keys`), NFR-08.
- **Enc** means the field or file is AES-256-GCM encrypted with that key.
- **Live**: the API container's own filesystem (`/home/node/wa-live`), never a volume.

## Account and security data

| Data | Purpose | Where | Protection | Retention | Who can see it | Third parties |
|---|---|---|---|---|---|---|
| Email address | Sign-in, codes, security notices | DB `users.email` | Plain (needed to look up and email) | Until account deletion | The user (Settings → Account). Admins never see emails: the admin events view shows account IDs only | Brevo (recipient address) |
| Password | Sign-in | DB `users.password_hash` | Argon2id hash only (NFR-06) | Until account deletion | Nobody | — |
| Sign-in failure counter, lock time | Lockout (FR-02) | DB `users` | Plain | Reset on successful sign-in | Nobody (shown only as audit events) | — |
| Authenticator (TOTP) secret | Second factor (FR-05) | DB `users.totp_secret_enc` | Enc | Until turned off or account deleted | Nobody after set-up | — |
| Recovery codes | Access without the authenticator app | DB `users.recovery_codes` | SHA-256 hashes, single use | Until used or replaced | Shown once to the user at set-up | — |
| One-time codes (sign-up, step-up) | Verify email / step-up (FR-01, FR-10) | DB `otps` | Salted scrypt hash (NFR-06) | 10 min; deleted on use, after 5 wrong tries, or by the daily job | Nobody (the plain code exists only in the email) | Brevo (code inside the email) |
| Code-request and send timestamps | Rate limits (NFR-07, NFR-25) | DB `otp_requests`, `wa_sends`, `totp_failures` | Plain timestamps | 1 hour (daily job) | Nobody | — |
| Sessions: token hash, kind, IP, user agent, times | Signed-in devices (FR-03, FR-04) | DB `sessions` | Token stored as SHA-256 only | Idle 24 h / 14 days / sign-out; rows cleaned daily | The user (Settings → Security) | — |
| Privacy-notice acceptance time + version | NFR-23 evidence | DB `users` | Plain | Until account deletion | The user; included in the export | — |
| Audit log: event type, time, account ID, IP, user agent, short detail (e.g. chat name) | Accountability (FR-24) | DB `audit_events` (append-only, UPDATE blocked by a trigger) | Plain; never message text, codes or passwords | 180 days (NFR-13). On account deletion all entries are erased except one content-free `account_deleted` entry, itself removed after 180 days | The user (own entries); admins (all entries by account ID, no content) | — |

## WhatsApp data

| Data | Purpose | Where | Protection | Retention | Who can see it | Third parties |
|---|---|---|---|---|---|---|
| WhatsApp session (linked-device credentials) | Keep the link without re-scanning (NFR-16) | `wa-data/wa-sessions/RemoteAuth-<id>.zip.enc` | Enc (whole archive) | Until unlink or account deletion (FR-07, FR-23) | Nobody | — |
| Live Chromium profile (decrypted session) | Running link | Live (`/home/node/wa-live`) | Container filesystem only; not on any volume | While the link runs; deleted on unlink, idle eviction or account deletion | Nobody | WhatsApp (it *is* the linked device) |
| Linked name and phone number (the user's own) | Show the user which account is linked (UC-03) | DB `wa_links.name`, `wa_links.number` | Plain | Until unlink | The user | — |
| Read-only setting | FR-08 | DB `wa_links.read_only` | Plain | Until unlink (reset to ON) | The user | — |
| Chat list: chat ID, name, group flag, unread count, AI reading switch | Chats screen, consent (FR-09) | DB `chats` | Plain | Until unlink or account deletion | The user | — |
| Last-message preview per chat | Chats screen | DB `chats.last_message_enc` | Enc | Cleared with the message text (≤ 24 h, FR-21) | The user | — |
| Raw message text | Classification and the source view (FR-12, FR-17) | DB `messages.body_enc` | Enc (NFR-08) | **24 h after receipt** (`RETENTION_HOURS`, may be lowered, max 72, cannot be switched off); hourly purge | The user | **Groq**: only for chats with AI reading on |
| Message metadata: chat name, sender *display name*, time, own-message flag | Planner source line (FR-17) | DB `messages` | Plain; no phone numbers or WhatsApp IDs are stored as sender names | Deleted with the message (≤ 24 h) | The user | **Groq** (sender display name, chat name, time; NFR-11) |

## Planner, boards and companion

| Data | Purpose | Where | Protection | Retention | Who can see it | Third parties |
|---|---|---|---|---|---|---|
| Planner items: title, summary, time, place, link, assignee, due date, priority, source chat + sender, flags | The planner (FR-13, FR-16) | DB `items` | Plain; no copy of the message text | Until the user deletes them or the account is deleted | The user (web and extension) | — |
| Boards and cards | Boards (FR-19) | DB `boards.data` | Plain | Until deleted by the user / account deletion | The user; read-only to anyone with an active share link (FR-20). Shared views never include source messages | — |
| Board share token | Read-only share link (FR-20) | DB `boards.share_token_hash` | SHA-256 of a 128-bit+ random token | Until revoked or the board is deleted | The link holder | — |
| Preferences, streaks and badges | App settings, gamification | DB `state` | Plain | Until account deletion | The user | — |
| Companion reminders | FR-26 | DB `reminders` | Plain | Until deleted / account deletion | The user | — |
| Companion conversation | Pixel Cat replies | Not stored by the server (sent per request) | — | — | — | **Groq** (the companion conversation only, never WhatsApp messages) |

## Operator data

| Data | Purpose | Where | Protection | Retention | Who can see it | Third parties |
|---|---|---|---|---|---|---|
| Approved meeting-link domains | FR-18 | DB `settings` | Plain | Until changed | Admins (edit); users (read) | — |
| Health counters (link count, error counts, quota use) | FR-27 | Memory only | — | Until restart | Admins | — |
| Daily backups | NFR-17 | `wa-data/backups/whatsplan-<ms>.db.enc` | Enc; **no message text and no chat previews** | 7 days | Operators with the key | — |
| Data key | Decrypt the encrypted fields and files | `wa-keys` volume (`/run/whatsplan-keys/data.key`, mode 0600) | Kept apart from the data volume (A-6) | Until rotated | Operators with shell access | — |
| Container logs | Diagnostics | Docker log driver on the host | Contain no emails, codes, QR data or message text (PA-13) | Docker defaults (rotate on the host) | Operators | — |

## Third parties (shown to users in the privacy notice, NFR-23)

| Processor | What it receives | When | Why |
|---|---|---|---|
| Groq (AI inference) | Message text, sent time, sender display name, chat name; companion chat turns | Only for chats with AI reading on; companion only when used | Classification (FR-12) and companion replies (FR-26) |
| Brevo (email) | Recipient address, 6-digit code or security notice | Sign-up, step-up, lockout, duplicate sign-up notice | FR-01, FR-02, FR-10 |
| WhatsApp (Meta) | Normal linked-device traffic | While linked | The link itself (C-1); read-only by default |
| Have I Been Pwned (optional, `HIBP_CHECK=true`) | First 5 hex characters of the SHA-1 of a new password (k-anonymity) | Sign-up only | NFR-05 |

## Sign-off

| Release | Reviewed by | Date |
|---|---|---|
| 2.0 | | |
