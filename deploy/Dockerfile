# Build context is the REPO ROOT:  docker build -f deploy/Dockerfile -t safehaven-backend .
# One container runs: Express API (+ Drone simulator in-process, ticket 05) and, if present, the Python worker (ticket 06).

# ---- Stage 1: compile the backend ----
FROM node:22-bookworm-slim AS build
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci
COPY backend/tsconfig.json ./
COPY backend/src ./src
RUN npm run build

# ---- Stage 2: production node_modules only ----
FROM node:22-bookworm-slim AS deps
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# ---- Stage 3: runtime ----
FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production \
    PORT=3001 \
    SAFEHAVEN_CONFIG_DIR=/app/config \
    PATH=/opt/venv/bin:$PATH
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-venv python3-pip ffmpeg ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && python3 -m venv /opt/venv

WORKDIR /app
COPY --from=deps  /app/backend/node_modules ./backend/node_modules
COPY --from=build /app/backend/dist         ./backend/dist
COPY backend/package.json                   ./backend/package.json
COPY config                                 ./config
# worker/ may only hold a placeholder today. requirements.txt is optional (installed only when it exists).
COPY worker                                 ./worker
# Demo footage (ticket 13). footage/ holds only a README until the clip is placed; config/detection.json video.path is relative to /app.
COPY footage                                ./footage
RUN if [ -f /app/worker/requirements.txt ]; then pip install --no-cache-dir -r /app/worker/requirements.txt; else echo "no worker/requirements.txt, skipping pip install"; fi
COPY deploy/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod 0755 /usr/local/bin/entrypoint.sh \
 && chown -R node:node /app

USER node
WORKDIR /app/backend
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3001)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
