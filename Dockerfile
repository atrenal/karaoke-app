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

# yt-dlp for the opt-in video fallback and "yt-dlp first": off until a host
# switches one on. The fallback only fetches videos whose owners block embedding;
# yt-dlp first fetches every YouTube song. The standalone binary needs no
# Python. The version is pinned, and the download must match the release's
# SHA2-256SUMS, whose signature is checked against yt-dlp's signing key
# (docker/yt-dlp-public.key, from the yt-dlp repository). YouTube changes often:
# bump YTDLP_VERSION (and rebuild) when copies stop working. No ffmpeg: copies are
# single files (often 360p).
FROM base AS ytdlp
ARG TARGETARCH
ARG YTDLP_VERSION=2026.12.12
RUN apk add --no-cache gnupg
COPY docker/yt-dlp-public.key /tmp/yt-dlp-public.key
RUN set -eux; \
  case "${TARGETARCH:-amd64}" in \
    arm64) file=yt-dlp_musllinux_aarch64 ;; \
    *) file=yt-dlp_musllinux ;; \
  esac; \
  mkdir /out; cd /out; \
  base="https://github.com/yt-dlp/yt-dlp/releases/download/${YTDLP_VERSION}"; \
  wget -q "$base/$file" "$base/SHA2-256SUMS" "$base/SHA2-256SUMS.sig"; \
  export GNUPGHOME="$(mktemp -d)"; \
  gpg --batch --import /tmp/yt-dlp-public.key; \
  gpg --batch --verify SHA2-256SUMS.sig SHA2-256SUMS; \
  grep " ${file}\$" SHA2-256SUMS | sha256sum -c -; \
  mv "$file" yt-dlp; chmod 755 yt-dlp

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

# The starter song catalog (CC0, from MusicBrainz and ListenBrainz). A full one goes in the volume as
# /data/songs.tsv or /data/songs.tsv.gz (see docs/SONG-CATALOG.md).
COPY --from=builder --chown=nextjs:nodejs /app/catalog ./catalog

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

# yt-dlp for the opt-in video fallback (see the ytdlp stage): read-only, owned by
# root, so the server can neither update nor replace it.
COPY --from=ytdlp /out/yt-dlp /app/bin/yt-dlp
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
