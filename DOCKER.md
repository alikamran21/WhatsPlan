# Running WhatsPlan 2.0 with Docker

```bash
docker compose up -d --build        # from the repo root
```

Open **http://localhost:8090**. The first build takes several minutes, because the api image installs
Chromium. Run compose **from the repo root**: the seccomp profile path is relative to it.

Stop with `docker compose down`. Add `-v` only if you really mean to delete every account, the
WhatsApp links **and the encryption key**.

## Services

| Service | Image | Published | Role |
|---|---|---|---|
| `proxy` | `nginx:1.27-alpine` | `127.0.0.1:8090` (`HTTP_BIND`, `HTTP_PORT`) | The only entry point. `/api/*`, `/socket.io/*` (WebSocket) and `/health` go to `api`; everything else, including `/b/<token>` shared boards, goes to `web`. Same origin, so cookies and CORS stay simple. |
| `api` | `./server` | `127.0.0.1:4000` (legacy, loopback only) | Node 22 API + one Chromium per linked WhatsApp account. Runs as `node` (uid 1000). |
| `web` | `./Dockerfile` | — | TanStack Start SSR server on :8080. Runs as `node`. `VITE_API_URL` defaults to empty, meaning same origin. |

| Volume | Mounted at | Holds |
|---|---|---|
| `wa-data` | `/app/data` | `whatsplan.db` (SQLite), `wa-sessions/*.zip.enc` (encrypted WhatsApp sessions), `backups/*.db.enc` (encrypted daily backups, 7 days) |
| `wa-keys` | `/run/whatsplan-keys` | `data.key`, the AES-256-GCM key. It is on a **separate** volume, so a copy of `wa-data` alone can't be decrypted (NFR-08). Back it up (docs/OPERATIONS.md §4). |

The decrypted, live Chromium profile of a running link lives in the container's own filesystem
(`/home/node/wa-live`), never on a volume.

## Configuration

- **`deploy/api.defaults.env`** (committed) provides safe defaults: `NODE_ENV=production`,
  `CORS_ORIGIN` and `PUBLIC_APP_URL` set to `http://localhost:8090`, and `TZ=Asia/Karachi`.
- **`server/.env`** (optional, never committed) is loaded after it and wins. Every variable is
  documented in `server/.env.example`.
- **Production** needs at least:

```ini
CORS_ORIGIN=https://whatsplan.social
PUBLIC_APP_URL=https://whatsplan.social
BREVO_API_KEY=...
EMAIL_FROM=WhatsPlan <noreply@whatsplan.social>
GROQ_API_KEY=...
ADMIN_EMAILS=ops@example.com
```

- **Changing `HTTP_PORT`:** also set `CORS_ORIGIN` and `PUBLIC_APP_URL` to the new origin in
  `server/.env`.
- **Applying changes:** `docker compose up -d api`

## Chromium sandbox (NFR-14)

The API never launches Chromium with `--no-sandbox`. Inside the container, Chromium's sandbox
creates an **unprivileged user namespace**. Docker's default seccomp profile only allows the
`clone`/`unshare` namespace flags to containers with `CAP_SYS_ADMIN`, so the `api` service uses
`deploy/seccomp/chromium.json`. That profile is Docker's default plus `clone`, `unshare`, `setns`
and `chroot`; it is regenerated with `deploy/seccomp/make-chromium-profile.py`.

On top of that profile, the container:

- runs as uid 1000
- keeps **no** capabilities (`cap_drop: [ALL]`)
- sets `no-new-privileges`

So the namespaces Chromium creates give it nothing on the host.

The host kernel must allow unprivileged user namespaces:

- **Ubuntu 22.04 / Debian 12:** allowed by default, nothing to do.
- **Ubuntu 23.10 / 24.04+:** AppArmor restricts them
  (`kernel.apparmor_restrict_unprivileged_userns=1`). Either set that sysctl to `0`, or give the
  container an AppArmor profile that allows `userns`. If the sandbox can't start, linking fails
  with a "No usable sandbox" error in `docker compose logs api`. **Do not** add `--no-sandbox` as
  a workaround.

To check (NFR-14 metric):

```bash
docker compose exec api ps -eo user:12,pid,args | grep -i chrom   # every Chromium line: user "node"
```

## TLS (NFR-04)

**A. Host nginx in front (the current VM).** Install `deploy/nginx/host-tls.conf`, which gives you:

- TLS 1.2/1.3 only
- `http://` redirected to `https://` with a 301
- HSTS with a one-year max-age
- everything proxied to `127.0.0.1:8090`

```bash
sudo cp deploy/nginx/host-tls.conf /etc/nginx/sites-available/whatsplan.conf
sudo ln -sf /etc/nginx/sites-available/whatsplan.conf /etc/nginx/sites-enabled/whatsplan.conf
sudo nginx -t && sudo systemctl reload nginx
```

**B. No host nginx.** The proxy container becomes the TLS edge on 80/443, using certificates from
the host's `/etc/letsencrypt`:

```bash
sudo certbot certonly --standalone -d whatsplan.social      # once, before the first start
WP_DOMAIN=whatsplan.social docker compose -f docker-compose.yml -f docker-compose.tls.yml up -d --build
```

## Upgrading the existing VM from the prototype

The CI deploy job does steps 1 and 2 automatically, in this order: build first, so a failed
build leaves the old site running, then migrate, then start. Step 3 is a one-time manual change.

1. **Build:** `sudo docker compose build`.
2. **Volume migration, then start:** `sudo bash deploy/migrate-v2.sh && sudo docker compose up -d --remove-orphans`.
   - The migration is idempotent. It deletes the prototype's unencrypted `store.json` and
     `wwebjs_auth/` sessions (PA-03, PA-08), which v2.0 can't use.
   - It also gives the `wa-data` volume to uid 1000, so the non-root API can write to it.
   - Users sign up again and re-link WhatsApp once.
   - The old host nginx keeps working unchanged: `127.0.0.1:8090` now answers for every path,
     and `127.0.0.1:4000` still answers for `/api` and `/socket.io`.
3. **Host nginx:** replace the old server block with `deploy/nginx/host-tls.conf` (above), which
   sends everything to `:8090`. Then remove the `127.0.0.1:4000` port from the `api` service in
   `docker-compose.yml`.
4. **`server/.env`:** remove the prototype variables that no longer exist (`READ_ONLY`,
   `WATCH_CHATS`, `WATCH_DMS`, `VERIFY_WINDOW_SECONDS`, `OTP_TTL_MINUTES`, `GEMINI_*`,
   Firebase), and add `ADMIN_EMAILS`.

## Useful commands

```bash
docker compose ps                         # health of all three services
docker compose logs -f api                # API log (no emails, codes, QR data or message text)
docker compose exec api ls /app/data/backups
docker compose build api && docker compose up -d api   # rebuild only the API
```

Backups, the restore drill, key handling and monitoring are covered in
[docs/OPERATIONS.md](docs/OPERATIONS.md).
