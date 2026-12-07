# WhatsPlan 2.0 — operations runbook

For the administrator class in SRS 2.3: deploy, monitor, back up, restore, rotate keys, and run
the checks that are procedures rather than code (NFR-03, NFR-15, NFR-17, NFR-18).
Commands assume the repo root on the VM (`~/WhatsPlan`) and the compose project `whatsplan`.

## 1. Deploy and configuration

- Deploys happen from CI only: a push to `main` runs the secret scan, server tests and web
  build, and deploys if all three pass (`.github/workflows/ci.yml`). See DOCKER.md for the
  container layout and the one-time host-nginx migration.
- Configuration lives in `server/.env` on the VM. It is untracked and never committed. Every
  variable is documented in `server/.env.example`. In production, set at least:
  `CORS_ORIGIN=https://whatsplan.social`, `PUBLIC_APP_URL=https://whatsplan.social`,
  `BREVO_API_KEY`, `EMAIL_FROM`, `GROQ_API_KEY`, and `ADMIN_EMAILS`.
- After editing `server/.env`, apply it with: `sudo docker compose up -d api`

## 2. Uptime monitoring (NFR-15: ≥ 99 % per calendar month)

- Point an external monitor at `https://whatsplan.social/health`, polling every 1 minute.
  UptimeRobot, Better Stack or Healthchecks.io free tiers are enough (C-4).
- `/health` returns `200 {"ok":true}` and nothing else. It does not depend on WhatsApp, so a
  WhatsApp outage does not count as downtime (A-2).
- Alert both team members by email after 2 consecutive failures.
- Budget: 99 % of a 30-day month allows about **7 h 18 min** of downtime. Announced maintenance
  doesn't count; post it in the status page or group chat at least 24 h ahead.
- Monthly: export the monitor's report and file it with the date in the team drive.
- Inside the stack, Docker health checks restart unhealthy containers (`api` checks
  `/health`, `proxy` checks itself). Check with `sudo docker compose ps`.

## 3. Backups and the monthly restore drill (NFR-17)

What the API does by itself:

- **Database:** WAL mode with `synchronous=FULL`, so a write the API has acknowledged survives
  a restart.
- **Daily backup:** once a day (and at start-up) it writes an encrypted copy of the database to
  `/app/data/backups/whatsplan-<epoch-ms>.db.enc`, and keeps 7 days of them.
- **Encryption:** each backup is AES-256-GCM with the data key, format
  `"WPE1" | IV | tag | ciphertext`.
- **No message text:** the copy has the `messages` table emptied and chat previews cleared
  before encryption, so backups never hold message text (FR-21).

Off-host copies:

- The backup files sit on the same disk as the data, so copy them off the VM daily, e.g. with a
  root cron job running `docker run --rm -v whatsplan_wa-data:/d alpine tar -C /d -cf - backups`
  piped to your storage.
- **Back up the key separately** (section 4). A backup without its key is useless; a backup
  stored next to its key gives NFR-08 nothing.

Monthly restore drill (≈ 10 minutes, record the date and result in the team log):

```bash
# 1. Pick the newest backup
sudo docker compose exec api ls -l /app/data/backups

# 2. Decrypt it inside a throw-away container that has the key mounted,
#    and check integrity + row counts (confirms the messages table is empty)
sudo docker compose run --rm --no-deps -v "$PWD/deploy:/tools:ro" api \
  node /tools/decrypt-backup.mjs --key /run/whatsplan-keys/data.key \
  /app/data/backups/whatsplan-<ms>.db.enc /app/data/drill.db --check

# 3. Expect "integrity_check: ok" and "OK: backup holds no message text".
#    Then remove the drill copy
sudo docker compose run --rm --no-deps api rm -f /app/data/drill.db
```

A real restore, e.g. after database corruption:

```bash
sudo docker compose stop api
# decrypt the chosen backup to /app/data/restore.db as in step 2 (add --check), then:
sudo docker compose run --rm --no-deps api sh -c '
  cd /app/data &&
  mkdir -p broken && mv whatsplan.db* broken/ 2>/dev/null;
  mv restore.db whatsplan.db'
sudo docker compose start api
```

After a restore:

- **What comes back:** accounts, sessions, chat settings, planner items, boards and the audit
  log, as of the backup time.
- **What doesn't:** raw messages from the last ≤ 24 h. That's intended.
- **WhatsApp links:** they come back without a new scan, because the encrypted session archives
  in `wa-sessions/` are separate files and are not part of the database backup.
- **Cleanup:** delete `broken/` once the restore is confirmed.

## 4. Keys (NFR-08, NFR-12)

- **Data key:** `/run/whatsplan-keys/data.key` on the `wa-keys` volume. It is 32 random bytes in
  base64, mode 0600, created on first start. It encrypts message text, chat previews, TOTP
  secrets, the WhatsApp session archives and the backups. Keep it **off** the data volume (A-6).
- **Back it up once** to the team password manager, and again after every rotation:
  `sudo docker compose exec api cat /run/whatsplan-keys/data.key`
- **Alternative:** set `DATA_ENCRYPTION_KEY` in `server/.env`, which takes precedence over the
  key file. This keeps the key in the file system of the host, not in any volume.
- **Rotating the data key.** v2.0 has no in-place re-encryption tool, so rotation means a fresh
  start of the encrypted data:
  1. Announce maintenance.
  2. Take a backup and make sure the drill passes with the old key.
  3. Stop the stack.
  4. Delete `wa-sessions/*` and `backups/*`, and replace the key file. Users re-link WhatsApp
     once; messages are at most 24 h old anyway.
  5. Re-enter TOTP: users with the authenticator turned on must set it up again (an admin can't
     reach content, so do this with a one-off SQL update clearing `totp_*` and
     `recovery_codes`).

  Rotate immediately if the key may have leaked. A re-encryption tool is a candidate change
  request.
- **API keys** (Groq, Brevo): only in `server/.env`. To rotate, create the new key in the
  provider console, update `server/.env`, run `docker compose up -d api`, then revoke the old
  key. CI's gitleaks job blocks any commit that contains a key.

## 5. Message retention (FR-21)

- `RETENTION_HOURS` defaults to 24. You may **lower** it (minimum 1); values above 72 are
  capped at 72, and `0`, empty or invalid means 24. The purge cannot be switched off.
- The purge runs hourly and at start-up, and logs one line with the count deleted.
- Planner items stay. Their source view shows "original message deleted after 24 hours".

## 6. Administrators (FR-05, FR-27, UC-09)

1. Add the person's email to `ADMIN_EMAILS` in `server/.env` (comma-separated), then run
   `docker compose up -d api`.
2. They sign up (or sign in) as normal, and set up an authenticator app in Settings → Security.
   The admin dashboard stays locked (`TOTP_SETUP_REQUIRED`) until they do, and admins can't
   turn TOTP off.
3. Admin sessions are refused (403, and logged as `admin_access_denied`) on every chat,
   message, planner, board, reminder and WhatsApp route. Use a separate personal account for
   your own planner.
4. The dashboard covers:
   - active links
   - classifier mode
   - error counts
   - Groq and Brevo quota use against `GROQ_DAILY_LIMIT` / `BREVO_DAILY_LIMIT`
   - security events by account ID, which can be filtered (e.g. `account_locked` in the last
     24 h)
   - the approved meeting-link domains (FR-18)

   Every change to the domains is logged.

## 7. NFR-03 load test (8 linked accounts on 2 vCPU / 4 GB)

Run once in sprint 1 on a VM the same size as production (not on production):

1. Create 8 test accounts and link 8 test WhatsApp numbers (Linked devices QR).
2. Turn AI reading on for one test group per account.
3. From a ninth phone, post one message per second in total, spread across the 8 groups, for
   30 minutes. A short script driving WhatsApp Web on a separate machine, or two people taking
   turns, both work.
4. Record:
   - `docker stats` every 30 s (CPU %, memory of `whatsplan-api`)
   - the API's `[ai]` timing lines, to get item latency: message time → item time in the
     planner, p95 ≤ 5 s with Groq, ≤ 1 s keyword-only (NFR-01)
   - any `Target closed` or OOM events
5. **Pass:** p95 latency is met throughout, there are no OOM kills, and memory stays under
   3.5 GB. If it fails, raise a change request (SRS 8.3) to lower the figure in NFR-03 or the
   per-account resources.

## 8. NFR-18 usability test (4 of 5 first-time users finish set-up in ≤ 5 minutes)

1. Recruit 5 students who have never used WhatsPlan. Use a fresh test deployment with Brevo
   configured.
2. Task card, given verbatim: "Create an account, connect your WhatsApp, and let WhatsPlan read
   one group of your choice."
3. Moderator rules: think-aloud, no help unless the participant is stuck for 60 s (that counts
   as a failure).
4. Time each participant from the first page load to the first chat showing AI reading **on**.
5. Record per participant: time, completed (yes/no), and every hesitation point.
6. **Pass:** at least 4 of 5 complete within 5:00. File the sheet and turn the top three
   hesitation points into issues.

## 9. Change management (SRS 8.3)

Requirement changes go through a GitHub issue using the **Requirement change** template
(`.github/ISSUE_TEMPLATE/requirement-change.md`), get a CR number, and are recorded in
[CHANGE-LOG.md](CHANGE-LOG.md) **before** the code change (NFR-22). Security-type changes need a
second reviewer.
