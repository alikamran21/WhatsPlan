# WhatsPlan: project history

## 1. Hackathon prototype (June 2026)

We built WhatsPlan in four days (17 to 21 June 2026) for the **KrackedDevs Vibeathon**, an online
hackathon run by the KrackedDevs developer community. It placed **4th**.

- **18 June:** front end.
- **18–19 June:** WhatsApp bridge and classifier.
- **20 June:** first deployment at whatsplan.social.

The prototype had:

- a React 19 / TanStack Start front end
- a Node.js + Express + Socket.IO back end
- `whatsapp-web.js` driving a headless Chromium
- a Groq classifier with a keyword fallback
- a 24-hour message purge
- boards, eight themes, streaks and badges

After the hackathon we added:

- multi-tenant sessions (one WhatsApp link per browser)
- a Chrome extension
- the animated Pixel Cat companion with AI replies and reminders
- instant loading from a local cache
- a GitHub Actions deploy to one VM behind nginx and Let's Encrypt

It was built to win a demo, not to look after people's data.

## 2. Prototype review (November 2026)

For CS325 (Software Engineering, Fall 2026, Option B) we reviewed every server module, the extension
and the deployment files. Each of the 18 findings (PA-01 to PA-18, SRS Appendix C.1) became one or
more requirements in the **WhatsPlan 2.0 SRS**, which has 27 functional and 25 non-functional
requirements. The worst findings:

| ID | Finding |
|---|---|
| PA-01 | Identity was a random ID in `localStorage`, sent as `X-WP-Session`. It never expired, and anyone who copied it got the WhatsApp link. |
| PA-02 / PA-04 | One-time codes came from `Math.random()`, were stored in plain text, and code requests had no limit. |
| PA-03 | Everything lived in one plain-text JSON file. |
| PA-07 | Sending was allowed unless `READ_ONLY=true` was set. |
| PA-08 | WhatsApp session folders sat unencrypted on the Docker volume. |
| PA-09 | The extension had host access to every site plus `scripting`, and copied the session ID out of any open tab. |
| PA-14 | Chromium ran with `--no-sandbox`. |
| PA-17 | There was no audit trail at all. |

## 3. Version 2.0 (December 2026)

Version 2.0 keeps the web app, the API, the WhatsApp bridge, the classifier with its fallback and
the 24-hour purge. Everything else was replaced or hardened. This is SRS Table 3, as implemented:

| Area | Prototype | Version 2.0 |
|---|---|---|
| Identity | Random session ID in `localStorage`; no account or recovery | Email and password accounts with email verification, server-side sessions (idle 24 h, absolute 14 days), lockout after 5 failures, authenticator app (TOTP), session list with "end session" |
| Verification codes | `Math.random()`, plain text, unlimited requests | 6 digits from a CSPRNG, scrypt-hashed, 10-minute expiry, 5 tries, 5 requests an hour |
| Storage | `data/store.json` rewritten on every change | SQLite (WAL, `synchronous=FULL`); message text, previews, TOTP secrets and WhatsApp session archives encrypted with AES-256-GCM; key on a separate volume; daily encrypted backups without message text |
| WhatsApp sending | On unless `READ_ONLY=true` | Read-only for every new link; turning it off needs a step-up and is logged; max 20 sends/hour |
| Consent | Server-wide `WATCH_CHATS` filter; 30-second verification window | Per-chat AI reading switch, off by default; 5-minute step-up window (CR-02) |
| AI | Loose parsing of the model reply | Message as quoted data in a fixed prompt, strict output schema, 10 s timeout → keyword classifier, links kept only if they appear in the message, approved meeting domains only |
| Browser extension | All-sites host access + `scripting`; read the site's storage | Own sign-in and revocable token; host access to the WhatsPlan origin only (CR-03) |
| Data rights | 24 h purge (could be turned off); no export or deletion | Purge can't be turned off (max 72 h); JSON export; account deletion |
| Accountability | Console logs with email addresses | Append-only audit log (180 days) shown to each user; admin health view with no access to content; no emails or codes in logs |
| Platform | Root containers, `--no-sandbox`, all ports public, deploy on every push | Non-root containers, Chromium sandbox on (seccomp profile), only the proxy is published, TLS 1.2+ with HSTS, CI runs a secret scan and tests before any deploy |
| UI | Eight themes on the WhatsApp-green palette | One Nothing-style design (CR-04); Calls tab removed |

The full list of change requests is in [docs/CHANGE-LOG.md](docs/CHANGE-LOG.md). Operating
procedures are in [docs/OPERATIONS.md](docs/OPERATIONS.md).

## 4. Upgrading a prototype deployment

Prototype data can't be carried over. Accounts are new, and the old WhatsApp sessions were stored
unencrypted. The deploy pipeline runs `deploy/migrate-v2.sh` once. It removes `store.json` and the
old `wwebjs_auth/` sessions from the volume and hands the volume to the non-root container user.
Users then create an account and link WhatsApp again. See [DOCKER.md](DOCKER.md) for the host-nginx
change.

## 5. Team

Fatima Rehman (group lead) and Ali Kamran. CS325 instructor: Mr. Muhammad Huzaifa Shah.
