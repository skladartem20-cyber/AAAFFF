# syntax=docker/dockerfile:1
# ============================================================================
# Stage 1: builder - install dependencies and compile better-sqlite3
# ============================================================================
FROM node:20-bookworm-slim AS builder

WORKDIR /app

# Build tools for the better-sqlite3 native module
RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 make g++ ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Copy package manifests first for better layer caching
COPY package*.json ./

# Install production dependencies (native module compiled here)
RUN npm install --omit=dev --no-audit --no-fund \
    && npm cache clean --force

# ============================================================================
# Stage 2: runtime - minimal image with app source and compiled modules
# ============================================================================
FROM node:20-bookworm-slim AS runtime

# tini - proper PID 1 init (forwards SIGTERM, reaps zombies)
RUN apt-get update && apt-get install -y --no-install-recommends tini ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Bring compiled dependencies from the builder stage
COPY --from=builder /app/node_modules ./node_modules

# Copy the entire build context (server/, public/, package.json, etc).
# Using "COPY . ." avoids failures if individual folders are nested
# differently; .dockerignore keeps node_modules, .env and the db out.
COPY . .

# Data and backup directories, owned by the non-root node user
RUN mkdir -p /app/data /app/backups && chown -R node:node /app

USER node

ENV NODE_ENV=production \
    PORT=3000 \
    DB_PATH=/app/data/hookah.db

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=5 \
  CMD node -e "require('http').get('http://127.0.0.1:'+(process.env.PORT||3000)+'/health', r => process.exit(r.statusCode===200?0:1)).on('error', () => process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["sh", "-c", "node server/seed.js && exec node server/index.js"]
