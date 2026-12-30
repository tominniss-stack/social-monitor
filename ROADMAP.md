# Comment Desk — Roadmap

> Social comment inbox and insights for Facebook and Instagram (repo: `tominniss-stack/social-monitor`).

## Done
- [x] **Phase 1 — Meta Community Intelligence**: Meta monitoring, comment/engagement collection and the core dashboard (`README.md`, `spec.md`, `antigravity_build_specification.md`).
- [x] **Security audit & hardening (2026-10 → 2026-12-29)**: Edge↔Node HMAC-signed identity headers, fail-closed production auth, workspace scoping (IDOR fixes), token stripping, per-user rate limits, timing-safe verify token, prompt hardening, pinned GitHub Actions.
- [x] **Full audit + fixes (2026-12-29)** — see `plans/audit-2026-12-29.md`: safe reconcile (canary, circuit breaker, grace period, Batch API), idempotent webhook pipeline, reply de-duplication, `appsecret_proof`, Graph API v26.0, brand links in drafts, dedicated `AUTH_INTERNAL_SECRET`, 403 handling, Prisma migrations, Vercel/Supabase support, Docker healthcheck.
- [x] **Rename to Comment Desk (2026-12-30)**: UI, titles, docs; demo data uses a fictional UK coffee roaster, "Fieldnote Coffee".
- [x] **Platform upgrade (2026-12-30)**:
  - Next.js 14.2 → **16.5** (Turbopack, async request APIs) and React 18 → **19.3**; `middleware.ts` → `src/proxy.ts` (Node.js runtime).
  - ESLint 8 `next lint` → ESLint 9 flat config; React hooks v7 rules (theme provider rewritten with `useSyncExternalStore`).
  - **CSP nonces**: per-request `script-src 'nonce-…' 'strict-dynamic'`, no `'unsafe-inline'` scripts; API responses `default-src 'none'`.
  - Signed identity headers now carry a timestamp (5-minute validity).
  - Startup checks (`src/instrumentation.ts`) stop the server on broken auth config.
  - Server-side workspace gate with a "no access" page.
  - In-app rate limits shared across instances via Postgres (`RateLimitWindow`).
  - Comments Meta reports missing are hidden during the deletion grace period.
  - End-to-end suites moved into `e2e/` and run in CI against Postgres + pgvector; GitHub Actions on current majors (v7).

- [x] **Security audit (2026-12-30)**: cross-site request guard on every write (Access cookie is `SameSite=None` by default), JSON-only request bodies, replies posted at most once across instances (`SendLock`) and never blindly retried after an unclear Meta failure, Graph API timeouts, RS256-only Access JWTs, read-only CI token.

## What's Left
- [ ] **Inngest zod advisory**: `inngest@4.x` pins `zod@3.25` (GHSA "exhaust memory while validating oversized constrained collections", fixed in zod 4.6.6). Upgrade once Inngest moves to zod 4. Reachable only through Inngest's signed requests.
- [ ] **Transitive moderate advisories** in Inngest's optional OpenTelemetry GCP detector chain (`gaxios → rimraf → glob/minimatch`); never handle user input. Clears with an upstream bump.
- [ ] **Phase 2 — LinkedIn Integration**: Company Page comments via the Community Management API (needs LinkedIn approval): org social action notifications webhook, Comments API client, parser, inbox support (no "hide" on LinkedIn).
- [ ] **Phase 3 — TikTok Integration**: TikTok comment monitoring and unified cross-channel engagement trends.
- [ ] **Product**: SLA alerts (Slack/email when a P1 waits too long), comment assignment, saved replies.
