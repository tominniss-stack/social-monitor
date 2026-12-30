# Social Monitor — Roadmap

> Centralised community & comment intelligence dashboard (`tominniss-stack/social-monitor`).

## Done
- [x] **Phase 1 — Meta Community Intelligence**: Implemented Meta monitoring, comment/engagement collection, and core dashboard specification (`README.md`, `spec.md`, `antigravity_build_specification.md`).
- [x] **Security Audit & Hardening (2026-12-29)**:
  - Upgraded `next` from `14.2.23` → `14.2.35` (patching CVE-2025-29927 middleware bypass) and ran `npm audit fix` (resolving transitive `cross-spawn`).
  - Added Edge↔Node HMAC-SHA256 signing (`x-user-sig`) for middleware-forwarded `x-user-*` headers so forged identity headers are rejected even if middleware were bypassed, and blocked `provider === 'dev'` in production.
  - Made production auth fail closed in `src/lib/auth/index.ts` when Cloudflare Access env vars are missing unless `AUTH_PROVIDER=none` is explicitly set; updated `Dockerfile` with build-only auth placeholders.
  - Fixed cross-tenant IDORs by scoping all `/api/comments/[id]/*` routes, `/api/insights`, `/api/insights/generate`, `clustering-agent.ts`, and `/api/webhooks/simulate` to the caller's workspace (added nullable `workspaceId` to `ContentCluster`).
  - Stripped `PlatformAccount.accessToken` from `GET /api/comments` via a shared `SAFE_ACCOUNT_SELECT` and validated `?platform=` against the `Platform` enum.
  - Added per-user sliding-window rate limiting (`src/lib/rate-limit.ts`) on `/api/insights/generate`, `/api/comments/[id]/tone`, `/api/comments/bulk`, and `/api/webhooks/simulate`, plus a separate interactive daily LLM cap (`LLM_INTERACTIVE_DAILY_LIMIT`) in `src/lib/llm-budget.ts`.
  - Switched Meta `hub.verify_token` check to `crypto.timingSafeEqual`, hardened LLM triage/tone prompts with `system`/`prompt` separation and XML delimiters, and pinned GitHub Actions in `.github/workflows/ci.yml` to commit SHAs.
  - Second-pass hardening: removed non-secret `CF_ACCESS_AUD` from `x-user-sig` HMAC fallback secrets, isolated `BrandVoiceConfig` per workspace across `brand-voice.ts`, `/api/settings`, and `comment-pipeline.ts`, workspace-scoped analytics metrics in `metrics.ts`, validated/URL-encoded external IDs in `meta-graph.ts`, and verified owning account on `verb === 'remove'` GDPR deletions.

## In Progress
- *(None currently — all audit fixes verified via `prisma generate`, `tsc --noEmit`, `lint`, `verify:webhooks`, `verify:pii`, and `next build`)*

## What's Left
- [ ] **Database Schema Push**: Run `npm run db:push` against the live Postgres database to apply the new nullable `ContentCluster.workspaceId` column and index.
- [ ] **Major Framework Upgrade (Next.js 16 + React 19)**: Plan a dedicated upgrade from Next.js `14.2.35` to `16.5.3+` (and `inngest` once it ships `zod >= 4.6.6`) to clear the remaining upstream EOL Next 14 / transitive `npm audit` advisories.
- [ ] **CSP Nonce Migration**: Replace `script-src 'self' 'unsafe-inline'` in `next.config.mjs` with per-request middleware nonces.
- [ ] **Phase 2 — LinkedIn Integration**: Add LinkedIn page/post engagement ingestion and comment moderation queues per `antigravity_build_specification.md`.
- [ ] **Phase 3 — TikTok Integration**: Add TikTok comment monitoring and unified cross-channel engagement trends.
