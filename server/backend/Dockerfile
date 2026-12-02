# ---- Build stage: compile native modules (better-sqlite3, canvas, tfjs-node) ----
FROM node:22-bookworm-slim AS build

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 make g++ pkg-config ca-certificates \
      libcairo2-dev libpango1.0-dev libjpeg-dev libgif-dev librsvg2-dev \
    && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
# Retries cover flaky networks, including tfjs-node's TensorFlow download
# (done by its install script, which npm's own retry flags don't cover).
RUN for attempt in 1 2 3; do \
      npm ci --omit=dev --fetch-retries=5 --fetch-retry-mintimeout=20000 --fetch-retry-maxtimeout=120000 \
        && break; \
      if [ "$attempt" = 3 ]; then exit 1; fi; \
      echo "npm ci failed (attempt $attempt), retrying in 15s"; sleep 15; \
    done \
    && npm cache clean --force

# ---- Runtime stage ----
FROM node:22-bookworm-slim

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
      ffmpeg curl sqlite3 libheif-examples \
      libcairo2 libpango-1.0-0 libpangocairo-1.0-0 libjpeg62-turbo libgif7 librsvg2-2 \
    && rm -rf /var/lib/apt/lists/*

RUN groupadd -g 1001 alphacloud && \
    useradd -u 1001 -g alphacloud -m alphacloud

COPY --from=build /app/node_modules ./node_modules
COPY --chown=alphacloud:alphacloud package.json ./
COPY --chown=alphacloud:alphacloud src ./src
# Styles and fonts of the public share page.
COPY --chown=alphacloud:alphacloud public ./public

# Owned by the app user so fresh Docker volumes mounted here are writable.
RUN mkdir -p /app/data/logs /app/storage/hot /app/storage/cold \
    && chown -R alphacloud:alphacloud /app/data /app/storage

USER alphacloud

ENV NODE_ENV=production
# 3000: the app API (tailnet). 3001: public share links (Tailscale Funnel).
EXPOSE 3000 3001

HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
  CMD curl -f http://localhost:3000/health || exit 1

CMD ["node", "src/server.js"]
