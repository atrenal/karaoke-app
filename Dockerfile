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
# and the config next.config.ts, not the standalone server.
COPY --from=builder --chown=nextjs:nodejs /app/package.json /app/next.config.ts ./
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next ./.next

# Workspaces: the shared contract and the party server (node_modules/@karaoke/* link here)
COPY --from=builder --chown=nextjs:nodejs /app/packages ./packages

# Production-only node_modules (next, socket.io, zod, qrcode; no dev deps)
COPY --from=prod-deps --chown=nextjs:nodejs /app/node_modules ./node_modules

# SQLite lives here; mount a volume to keep the party across restarts.
RUN mkdir -p /app/data && chown nextjs:nodejs /app/data
ENV KARAOKE_DB=/app/data/karaoke.db
VOLUME ["/app/data"]

USER nextjs

EXPOSE 3000

ENV PORT=3000

CMD ["node", "packages/server/src/main.ts"]
