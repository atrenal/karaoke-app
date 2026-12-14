# Multi-stage build for the karaoke party server (Next.js + Socket.IO in one process)
FROM node:24-alpine AS base

# Install ALL dependencies (needed for build)
FROM base AS deps
RUN apk add --no-cache libc6-compat
WORKDIR /app
COPY package.json package-lock.json* ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/server/package.json ./packages/server/
RUN npm ci

# Install only production dependencies (for the final image)
FROM base AS prod-deps
RUN apk add --no-cache libc6-compat
WORKDIR /app
COPY package.json package-lock.json* ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/server/package.json ./packages/server/
RUN npm ci --omit=dev --ignore-scripts

# Build the web app
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build && rm -rf .next/cache

# Production image
FROM base AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nextjs

# The party server boots Next programmatically, so it needs the full build output
# and the config next.config.mjs (plain JS: no TypeScript in the image), not the standalone server.
COPY --from=builder --chown=nextjs:nodejs /app/package.json /app/next.config.mjs ./
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next ./.next

# Workspaces: the shared contract and the party server (node_modules/@karaoke/* link here)
COPY --from=builder --chown=nextjs:nodejs /app/packages ./packages

# The self-test (scripts/self-test.mjs) and the smoke test it runs, so an install can
# check itself: `docker run --rm <image> node scripts/self-test.mjs`.
COPY --from=builder --chown=nextjs:nodejs /app/scripts/self-test.mjs /app/scripts/smoke-party.mjs ./scripts/

# Production-only node_modules (next, socket.io, zod, qrcode; no dev deps)
COPY --from=prod-deps --chown=nextjs:nodejs /app/node_modules ./node_modules

# The party server's SQLite database: room code, guests, queue, history, PIN hash.
# Mount a named volume here (see docker-compose.yml). A bind-mounted host folder must
# be writable by uid 1001, or the server can't open the database. One container per
# volume: two servers on one database would fight over the room.
RUN mkdir /data && chown nextjs:nodejs /data && chmod 700 /data
ENV KARAOKE_DB=/data/karaoke.db
VOLUME ["/data"]

# yt-dlp for the opt-in video fallback: off until a host switches it on, and only
# used for videos whose owners block embedding. The standalone binary needs no
# Python, and it updates itself at startup (yt-dlp -U), since YouTube changes often
# and old versions stop working. No ffmpeg: copies are single files (often 360p).
ARG TARGETARCH
RUN set -eux; \
  case "${TARGETARCH:-amd64}" in \
    arm64) file=yt-dlp_musllinux_aarch64 ;; \
    *) file=yt-dlp_musllinux ;; \
  esac; \
  mkdir -p /app/bin; \
  wget -q -O /app/bin/yt-dlp "https://github.com/yt-dlp/yt-dlp/releases/latest/download/$file"; \
  chmod 755 /app/bin/yt-dlp; \
  chown -R nextjs:nodejs /app/bin
ENV YTDLP_PATH=/app/bin/yt-dlp

# The commit this image was built from, shown by /healthz and the host screen.
# Pass --build-arg GIT_COMMIT=$(git rev-parse HEAD); without it, "unknown".
ARG GIT_COMMIT=unknown
ENV GIT_COMMIT=$GIT_COMMIT

USER nextjs

EXPOSE 3000

ENV PORT=3000

# /healthz answers once the database does.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/healthz" || exit 1

CMD ["node", "packages/server/src/main.ts"]
