# Multi-stage build for Karaoke For Jellyfin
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

# Build the application
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

# Production image
FROM base AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nextjs

COPY --from=builder /app/public ./public

RUN mkdir .next
RUN chown nextjs:nodejs .next

# Next.js standalone output (traced minimal deps)
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

# Custom server and the modules it requires
COPY --from=builder --chown=nextjs:nodejs /app/server.js ./
COPY --from=builder --chown=nextjs:nodejs /app/server ./server

# Workspaces: the shared contract and the party server (node_modules/@karaoke/* symlink here)
COPY --from=builder --chown=nextjs:nodejs /app/packages ./packages

# Production-only node_modules (socket.io, jellyfin sdk, etc. — no dev deps)
COPY --from=prod-deps --chown=nextjs:nodejs /app/node_modules ./node_modules

RUN mkdir -p /app/lyrics /app/media
RUN chown nextjs:nodejs /app/lyrics /app/media

# The party server's SQLite database: room code, guests, queue, history, PIN hash.
# Mount a named volume here (see docker-compose.yml). A bind-mounted host folder must
# be writable by uid 1001, or the server can't open the database. One container per
# volume: two servers on one database would fight over the room.
RUN mkdir /data && chown nextjs:nodejs /data && chmod 700 /data
ENV KARAOKE_DB=/data/karaoke.db
VOLUME ["/data"]

USER nextjs

EXPOSE 3000

ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

# /healthz is the party server's (it checks the database); /api/config is the
# current app's until PR 2b makes the party server the default command.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/healthz" \
   || wget -q -O /dev/null "http://127.0.0.1:${PORT}/api/config" || exit 1

CMD ["node", "server.js"]
