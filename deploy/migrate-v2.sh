#!/usr/bin/env bash
# One-time upgrade of the Docker volumes from the hackathon prototype to v2.0.
# Safe to run on every deploy: after the first run it only re-checks ownership.
#
# What it does:
#  1. The v2.0 api container runs as the non-root `node` user (uid 1000,
#     NFR-14). Volumes created by the prototype are owned by root, so they are
#     handed to uid 1000; otherwise the API cannot open its database.
#  2. Deletes the prototype's UNENCRYPTED data, which v2.0 cannot use and
#     which is exactly what PA-03 and PA-08 flagged:
#       store.json     (all accounts' codes, messages and plans in plain text)
#       wwebjs_auth/   (unencrypted WhatsApp sessions = full account access)
#       .wwebjs_cache/
#     Users re-link WhatsApp once after the upgrade (new accounts, new QR).
#
# Usage (from the repo root on the VM):  sudo bash deploy/migrate-v2.sh
set -euo pipefail

PROJECT="${COMPOSE_PROJECT_NAME:-whatsplan}"
VOL="${PROJECT}_wa-data"
NODE_UID=1000

if ! docker volume inspect "$VOL" >/dev/null 2>&1; then
  echo "[migrate-v2] no $VOL volume yet (fresh install) — nothing to migrate"
  exit 0
fi

# A container still running on the volume (e.g. the old prototype API) keeps
# writing its Chromium profile while we delete it, and `rm -rf` then fails with
# "Directory not empty". Stop anything using the volume first; the deploy's
# `docker compose up -d` starts the new containers afterwards.
MIGRATED="$(docker run --rm -v "$VOL:/data" alpine:3.20 sh -c '[ -f /data/.v2-migrated ] && echo yes || true')"
if [ "$MIGRATED" != "yes" ]; then
  USERS="$(docker ps -q --filter "volume=$VOL")"
  if [ -n "$USERS" ]; then
    echo "[migrate-v2] stopping containers that use $VOL before migrating"
    docker stop $USERS >/dev/null
  fi
fi

docker run --rm -v "$VOL:/data" alpine:3.20 sh -euc "
  if [ ! -f /data/.v2-migrated ]; then
    for p in /data/store.json /data/wwebjs_auth /data/.wwebjs_cache; do
      if [ -e \"\$p\" ]; then echo \"[migrate-v2] removing prototype data: \$p\"; rm -rf \"\$p\"; fi
    done
    date -u +%Y-%m-%dT%H:%M:%SZ > /data/.v2-migrated
  fi
  if [ \"\$(stat -c %u /data)\" != \"$NODE_UID\" ]; then
    echo '[migrate-v2] giving /data to uid $NODE_UID'
    chown -R $NODE_UID:$NODE_UID /data
  fi
  chmod 700 /data
"
echo "[migrate-v2] done"
