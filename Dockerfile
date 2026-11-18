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
COPY . .
RUN npx prisma generate
# Build-time-only placeholder: `next build` instantiates the Prisma client
# eagerly but never contacts it during the build. Real secrets (and any
# AUTH_PROVIDER / CF_ACCESS_* values) are supplied at runtime by Coolify.
# No auth vars are set here: with none at runtime the app defaults to
# AUTH_PROVIDER=none (trust the Cloudflare Access edge).
ENV NODE_ENV=production
ENV DATABASE_URL=postgresql://build:build@localhost:5432/build?schema=public
RUN npm run build

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3005
ENV HOSTNAME=0.0.0.0

RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nextjs

COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma

USER nextjs
EXPOSE 3005

CMD ["node", "server.js"]
