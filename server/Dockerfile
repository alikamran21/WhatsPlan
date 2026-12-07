# check=skip=SecretsUsedInArgOrEnv
# (WP_KEY_FILE is a file PATH, not a secret; the key itself is never in the image.)

# WhatsPlan 2.0 API: Node 22 (built-in node:sqlite) + Debian Chromium for
# whatsapp-web.js. Runs as the non-root `node` user with the Chromium sandbox
# ON (NFR-14). The sandbox needs the seccomp profile in deploy/seccomp/ — see
# docker-compose.yml and DOCKER.md.
FROM node:22-slim

# Chromium pulls in the shared libraries it needs. procps gives `ps` for the
# NFR-14 check ("every Chromium process runs as a non-root user").
RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium fonts-liberation ca-certificates tzdata procps \
 && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production \
    PUPPETEER_SKIP_DOWNLOAD=true \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium \
    DATA_DIR=/app/data \
    WP_KEY_FILE=/run/whatsplan-keys/data.key \
    WA_LIVE_DIR=/home/node/wa-live

WORKDIR /app

# Dependencies first so this layer caches across code changes.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

COPY src ./src

# Mount points owned by `node`, so fresh named volumes inherit the ownership:
#   /app/data              → SQLite DB, encrypted WhatsApp archives, backups
#   /run/whatsplan-keys    → the data key, on a SEPARATE volume (NFR-08)
#   /home/node/wa-live     → decrypted live Chromium profiles; container
#                            filesystem only, never the data volume
RUN mkdir -p /app/data /run/whatsplan-keys /home/node/wa-live \
 && chown -R node:node /app/data /run/whatsplan-keys /home/node/wa-live \
 && chmod 700 /app/data /run/whatsplan-keys /home/node/wa-live

USER node

EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:4000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

CMD ["node", "--disable-warning=ExperimentalWarning", "src/index.js"]
