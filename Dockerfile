# syntax=docker/dockerfile:1

FROM node:22-alpine AS base
# OpenSSL is required by the Prisma engines on Alpine.
RUN apk add --no-cache openssl

FROM base AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci

FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
# .dockerignore keeps host node_modules, .next and every .env file out of this copy,
# so the Linux install from the deps stage is never overwritten and no local secrets
# end up in the standalone output (Next copies .env files into .next/standalone).
COPY . .
# Build-time-only placeholders: `next build` imports Prisma and `src/lib/auth`
# eagerly but never contacts the DB or JWKS during the build. Because production
# auth fails closed when unconfigured, we pass build-only Cloudflare Access
# placeholders on the `npm run build` command (not persisted into the runner
# stage). Real secrets are supplied at runtime by Coolify. `npm run build` runs
# `prisma generate` first.
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV DATABASE_URL=postgresql://build:build@localhost:5432/build?schema=public
RUN AUTH_PROVIDER=cloudflare-access \
    CF_ACCESS_TEAM_DOMAIN=build.example.cloudflareaccess.com \
    CF_ACCESS_AUD=build-aud \
    npm run build

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3005
ENV HOSTNAME=0.0.0.0

RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 --ingroup nodejs nextjs

COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma

USER nextjs
EXPOSE 3005

# Unauthenticated liveness probe (/api/healthz returns no data). busybox wget ships with Alpine.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/api/healthz" || exit 1

CMD ["node", "server.js"]
