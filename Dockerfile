# WhatsPlan 2.0 website (TanStack Start SSR). Two stages: build a
# self-contained Node server (.output) with all client assets, then run it on a
# clean slim image as the non-root `node` user.

# ---- Build stage ----
FROM node:22-slim AS build
WORKDIR /app

# Dependencies first so this layer caches between rebuilds.
COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi

COPY . .

# Inlined into the client bundle at build time. Empty (the default) means
# same origin: the browser calls /api and /socket.io on the page's own origin,
# which the compose `proxy` service routes to the API.
ARG VITE_API_URL=""
ENV VITE_API_URL=$VITE_API_URL

# vite.config.ts sets the nitro preset "node-server" → .output/server/index.mjs
RUN npm run build

# ---- Runtime stage ----
FROM node:22-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8080 \
    HOST=0.0.0.0

# .output is self-contained (runs without node_modules).
COPY --from=build --chown=node:node /app/.output ./.output

USER node
EXPOSE 8080
CMD ["node", ".output/server/index.mjs"]
