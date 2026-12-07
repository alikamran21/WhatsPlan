# WhatsPlan — Chrome extension (v2.0)

A zero-build Manifest V3 extension. The popup shows your **planner** —
meetings, tasks and announcements — so you can check it without opening the
full website. It covers SRS requirement **FR-25** (and UR-09).

## Install (unpacked)

1. Open `chrome://extensions` and switch on **Developer mode** (top right).
2. Click **Load unpacked** and pick this `extension` folder.
3. Click the WhatsPlan icon in the toolbar.

## Sign in

The extension has **its own sign-in**. Enter your WhatsPlan email and password
(and your authenticator code or a recovery code if you turned that on). The
extension then gets its own session token, kept in `chrome.storage.local`, and
sends it as `Authorization: Bearer …` on every request.

- The session appears under **Settings › Security** on the website as an
  *Extension* session. Ending it there signs the popup out: its next request
  gets `401` and the popup asks you to sign in again.
- **Sign out** in the popup ends the session on the server and deletes the
  token. Only your email is remembered, to fill in the form next time.
- Accounts that haven't confirmed their email yet are sent to the website to
  finish sign-up. Administrator accounts have no planner.

## What it can and cannot access

| | |
|---|---|
| **Permissions** | `storage` only. Host access: `https://whatsplan.social/*` only. |
| **Reads** | Your meetings, tasks and announcements, and whether WhatsApp is linked (asked once when the popup opens). |
| **Writes** | Ticking a task done or not done. |
| **Never** | Reads website tabs or their storage (no `scripting`, `tabs` or content scripts), sends the website's cookies (`credentials: "omit"`), reads your chats or messages, or loads remote code or fonts. |

Everything from the server is put on the page as text (`textContent`), never
as HTML. A meeting link is clickable only when the server marks its domain as an
approved meeting service (FR-18). Any other link is shown as plain text with
"Not a known meeting service". Every item shows the chat and sender it came from,
"keyword match" when the keyword classifier sorted it (FR-14), and
"Incomplete — no time" when it has no time (FR-13).

The popup refreshes every 30 seconds while it is open; ⟳ refreshes now.

## Local development

The API address is a constant, so the shipped extension only ever talks to the
WhatsPlan origin. To point a **local copy** at your development server
(for example `http://localhost:4000`):

1. In `popup.js`, change `const API_BASE = "https://whatsplan.social";` to your
   local address.
2. In `manifest.json`, change `host_permissions` to match, e.g.
   `["http://localhost:4000/*"]`.
3. Reload the extension on `chrome://extensions`.

Don't commit either change: release builds must request host access for the
WhatsPlan origin only. No CORS setting is needed for the extension, because its host
permission covers the API, and the server accepts the extension's sign-in
request from its `chrome-extension://` origin.

## Files

| File | Role |
|---|---|
| `manifest.json` | MV3 manifest: popup, `storage` permission, host access to whatsplan.social |
| `popup.html` / `popup.css` | Sign-in and planner views, styled to `docs/design/DESIGN.md` (Nothing style, green accent) |
| `popup.js` | Sign-in (`POST /api/auth/login` with `client: "extension"`), planner (`GET /api/meetings`, `/api/tasks`, `/api/announcements`), task ticks (`PATCH /api/tasks/:id`), sign-out (`POST /api/auth/logout`) |
| `fonts/` | Geist and Doto (woff2) with their SIL Open Font License texts |
| `icons/` | `logo.svg` and the PNG icons rendered from it |

## Upgrading from version 1

Version 1 copied the website's session id out of open tabs. Version 2 removes
that, along with the `scripting` and `tabs` permissions and the content script.
It also clears the old stored values (`wp_sid`, `wp_api_url`, `wp_site_url`) the
first time the popup opens.
