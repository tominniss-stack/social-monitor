# Comment Desk

Comment Desk is a production-grade internal web application for ingesting Facebook Page and Instagram Business comments (both organic and paid/dark ad posts) in real time via Meta Graph API Webhooks, triaging them using an LLM with Structured Outputs, drafting human-in-the-loop replies, synchronising bi-directional reply states, and clustering recurring customer questions into actionable content briefs.

Designed with a platform-agnostic relational schema ready for LinkedIn (Phase 2) and TikTok (Phase 3).

---

## Features

- **Multi-Channel & Dark Ad Support**: Unified inbox for Facebook Pages and Instagram Business Accounts, handling both organic feed comments and dark/paid ad posts (resolving via `effective_object_story_id`).
- **Real-Time Webhook Pipeline (< 100ms)**: Cryptographic HMAC-SHA256 signature verification via `X-Hub-Signature-256`, hub challenge handshake handling, and asynchronous event ingestion well within Meta's 3-second SLA.
- **Bi-Directional Native State Sync**: Automatically detects replies sent by team members natively on Facebook or Instagram mobile apps, links them into comment threads, and marks parent triage records as `ANSWERED`.
- **LLM Triage & Draft Engine**: Classifies comments into Priority (`P1_CRITICAL` through `P4_LOW`), Category (`LEAD_ENQUIRY`, `PRODUCT_QUESTION`, etc.), Sentiment, reasoning, and pre-drafts replies matching brand guidelines (UK English). Status mapping follows the spec: `requiresHumanReply` → `DRAFT_READY` (draft present) / `NEEDS_REPLY` (no draft), otherwise `IGNORED`; comments matching the brand's escalation rules (model `escalate` flag, or a `P1_CRITICAL` `COMPLAINT_SUPPORT`) land in `ESCALATED`.
- **Dark-Post Resolution & Rate-Limit Backoff**: Facebook ad-object post IDs are resolved via `effective_object_story_id` (requires `ads_read`) and flagged `isPaidAd`; `x-app-usage` / `x-business-use-case-usage` headers drive a 60s cooldown at ≥ 90% utilisation and `Retry-After` is honoured on 429/503 (`getRateLimitStatus()` exposes the live figures).
- **Human-in-the-Loop Composer**: Review, edit, approve, or adjust draft tones (*"Shorter"*, *"More Empathetic"*, *"Include CTA"*), and publish directly back to Meta via the Graph API.
- **GDPR Compliance**: Hard-deletes comment data immediately when Meta sends `verb: "remove"` events.
- **Content Intelligence & Clustering**: Semantic grouping of customer inquiries and pain points over a rolling 30-day window using `pgvector` embeddings to synthesise actionable social content briefs.
- **SLA Analytics**: Tracks median Time-to-First-Response (TTFR) by priority, ingestion latency, AI classification override rate, and sentiment distributions.
- **Interactive Webhook Simulator**: Built-in testing suite to simulate realistic scenarios (Paid Ad Lead, Feature Question, Support Outage, Native Mobile Reply Sync, GDPR Deletion) without live Meta traffic.
- **Full Dark Mode**: System-aware and persistent light/dark mode with custom scrollbars and zero white-flash on page load.

---

## Tech Stack

- **Framework**: Next.js 16 (App Router, Turbopack, TypeScript, Route Handlers) on React 19
- **Styling**: Tailwind CSS, Lucide icons
- **Database & ORM**: PostgreSQL with `pgvector` extension, managed via Prisma ORM
- **AI / LLM Layer**: Vercel AI SDK (`ai` + `@ai-sdk/openai`), OpenAI `gpt-4o-mini` / `gpt-4o` with fallback deterministic classifiers
- **Background Queue**: Inngest (`comment/ingested` → durable function with retries, served at `/api/inngest`)
- **Validation**: Zod for structured outputs, webhook payloads, and API schemas

---

## Getting Started

### 1. Prerequisites
- Node.js 22 (`nvm use` reads `.nvmrc`). Node 22 ships npm 10, which is what CI and the Docker image use to validate `package-lock.json`; regenerate the lockfile with npm 10 (`docker run --rm -v "$PWD":/w -w /w node:22-alpine npm install --package-lock-only --ignore-scripts`) if you change dependencies on a newer npm.
- Docker (for PostgreSQL + pgvector)

### 2. Environment Variables
Copy `.env.example` to `.env`:
```bash
cp .env.example .env
```
Configure your credentials in `.env`:
- `DATABASE_URL`: PostgreSQL connection string with `pgvector`
- `META_APP_ID`, `META_APP_SECRET`: Meta Developer App credentials
- `META_WEBHOOK_VERIFY_TOKEN`: Verification token matching your Meta Webhook configuration
- `META_SYSTEM_USER_ACCESS_TOKEN`: Non-expiring System User Access Token with required permissions
- `OPENAI_API_KEY`: OpenAI API key (optional for local testing; deterministic fallbacks provided). `OPENAI_BASE_URL` points at any OpenAI-compatible endpoint; `OPENAI_TRIAGE_MODEL`, `OPENAI_REASONING_MODEL` and `OPENAI_EMBEDDING_MODEL` override the model IDs.
- `AUTH_INTERNAL_SECRET`: **required in production**, at least 32 random characters (`openssl rand -hex 32`). Signs the identity headers the proxy (`src/proxy.ts`) forwards to route handlers.

See `.env.example` for every variable with its default.

### 3. Start PostgreSQL with pgvector
```bash
docker run -d --name social-monitor-postgres -p 5435:5432 \
  -e POSTGRES_USER=postgres \
  -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=community_dashboard \
  pgvector/pgvector:pg16
```

### 4. Database Setup & Seeding
```bash
npm run db:migrate        # prisma migrate deploy: schema, pgvector extension and HNSW index
npx prisma db seed        # demo data; refuses to wipe a database that holds non-demo data
```
Migrations live in `prisma/migrations/`. `npm run db:migrate` uses `DIRECT_URL` when set (needed behind a transaction pooler such as Supabase port 6543), otherwise `DATABASE_URL`.

**Existing databases created with `prisma db push`:** mark the baseline as applied once, then deploy:
```bash
npx prisma migrate resolve --applied 0_init
npm run db:migrate
```
The second migration (`20261229000000_audit_fixes`) only adds columns and indexes, with `IF NOT EXISTS`, so it is safe on a database that was already pushed to the latest schema. `npm run db:push` still works for throwaway local databases.

**Creating new migrations:** `npx prisma migrate dev --create-only --name <change>`. Prisma cannot express the HNSW index on `Comment.embedding`, so it will propose `DROP INDEX "comment_embedding_hnsw_idx"`; delete that line from the generated SQL before applying.

The seed deletes every table first. It refuses to run with `NODE_ENV=production`, or against a database containing accounts or comments that are not the demo data, unless `SEED_ALLOW_RESET=1` is set.

### 5. Run the Application
```bash
# Development
npm run dev

# Production Build (standalone output, as used by the Docker image)
npm run build
npm run start:standalone
```
`npm run start` (`next start`) also works but Next.js warns that it is not the supported way to run `output: "standalone"` builds.
The application will be accessible at [http://localhost:3005](http://localhost:3005).

---

## Deployment

The app runs anywhere Next.js 16 runs (Node.js ≥ 20.9) with a Postgres database that has `pgvector`. Three tested shapes:

| | Docker / Coolify | Vercel | Supabase (database) |
|---|---|---|---|
| Runtime | `node server.js` (standalone), non-root, `HEALTHCHECK` on `/api/healthz` | Serverless functions (the proxy runs on Node.js) | n/a: pair with Docker or Vercel |
| Migrations | `npm run db:migrate` from CI or a workstation (the runtime image has no Prisma CLI) | Same, or in the build (see below) | Use the **direct** or **session** connection for migrations |
| Queue | Inngest recommended; direct mode works (in-process) | Inngest strongly recommended (the Vercel integration sets both keys); direct mode uses `waitUntil` | n/a |
| Reconcile cron | Any scheduler, every 15 min | `vercel.json` (daily on Hobby; `*/15` on Pro) | n/a |
| Rate limits (in-app) | Shared via Postgres (`RateLimitWindow`) | Shared via Postgres, across instances | n/a |

### Docker / Coolify

```bash
docker build -t social-monitor .
docker run -p 3005:3005 --env-file .env.production social-monitor
```
`.dockerignore` keeps `.env*`, `node_modules` and `.next` out of the build context, so local secrets never reach the image. All configuration is read at runtime. Run `npm run db:migrate` against the database before starting a new version.

### Vercel

1. Import the repository; the framework preset is detected. `vercel.json` sets the build command and the reconcile cron.
2. Set the environment variables from `.env.example` for Production (at minimum `DATABASE_URL`, `AUTH_INTERNAL_SECRET`, the auth provider settings, the Meta and OpenAI keys, `CRON_SECRET`). They are read at runtime.
3. Add the **Inngest** integration from the Vercel marketplace (sets `INNGEST_EVENT_KEY` / `INNGEST_SIGNING_KEY`) and sync the app URL `https://<domain>/api/inngest`.
4. Apply migrations: run `npm run db:migrate` from your machine or CI, or set the Vercel build command to `npm run db:migrate && npm run build` (with `DIRECT_URL` available at build time).
5. Cloudflare Access in front of a Vercel domain works with `AUTH_PROVIDER=cloudflare-access` (JWT verified in the proxy). Do **not** use `AUTH_PROVIDER=none` on Vercel: a `*.vercel.app` URL is publicly reachable, so the origin cannot be locked down.

`output: "standalone"` is ignored by Vercel. Long-running routes declare `maxDuration` (reconcile 300 s, Inngest 120 s, webhook 60 s); check your plan's function duration limit.

### Supabase

1. Enable the `vector` extension (Database → Extensions), or let the first migration create it.
2. Connection strings (Project Settings → Database):
   - **Vercel / serverless:** `DATABASE_URL` = the **transaction pooler** (port `6543`) with `?pgbouncer=true&connection_limit=1`; `DIRECT_URL` = the direct connection (or the session pooler on port `5432`). `npm run db:migrate` uses `DIRECT_URL`.
   - **Docker / long-lived server:** `DATABASE_URL` = the session pooler or direct connection; `DIRECT_URL` is not needed.
3. Run `npm run db:migrate`, then optionally `npx prisma db seed` for demo data.

---

## Testing

| Command | What it checks |
|---|---|
| `npm run lint` | ESLint 9 flat config (`eslint.config.mjs`, `eslint-config-next`) |
| `npx tsc --noEmit` | Types (run `npx next typegen` first on a fresh checkout) |
| `npm run verify:webhooks` / `verify:pii` / `verify:logic` | Pure unit checks: webhook parsing, PII redaction, and the decision rules (reconcile safety, re-triage, follow-ups, classifier, links, signed headers, CSP, cross-site guard, reply retry policy) |
| `bash e2e/run.sh` | End-to-end against the production build and a throwaway Postgres: startup refusal check, demo-mode suite (`AUTH_PROVIDER=none`), live-mode suite (real Cloudflare JWT verification; Meta Graph, OpenAI and the Access JWKS served by `e2e/mock-server.cjs`) |

`e2e/run.sh` needs `npm run build` first and a `DATABASE_URL` it may reset, for example:
```bash
docker run -d --name cd-e2e-pg -p 5499:5432 -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=comment_desk_e2e pgvector/pgvector:pg16
DATABASE_URL="postgresql://postgres:postgres@localhost:5499/comment_desk_e2e" E2E_PG_CONTAINER=cd-e2e-pg bash e2e/run.sh
```
(`E2E_PG_CONTAINER` is only needed when `psql` isn't installed.) CI runs all of this on every push, plus a Docker image build.

---

## Authentication (Cloudflare Access)

Identity is provided at the edge by **Cloudflare Access (Zero Trust)** and independently re-verified inside the app by `src/proxy.ts` (Next.js 16's replacement for middleware, running on Node.js), so a leaked origin or misconfigured bypass never becomes an open door. The provider is pluggable (`src/lib/auth/`) — swapping to Auth.js later is a single file plus an env var (see `plans/auth-wireframe.md`).

### How it works

1. Cloudflare Access enforces login for the dashboard hostname and injects a `Cf-Access-Jwt-Assertion` JWT (also set as the `CF_Authorization` cookie).
2. `src/proxy.ts` runs on every request except static assets. Paths in `PUBLIC_PATHS` (`src/lib/auth/public-paths.ts`) pass through and self-verify with their own secret; everything else must present a JWT that validates against `https://<CF_ACCESS_TEAM_DOMAIN>/cdn-cgi/access/certs` with the correct issuer and `CF_ACCESS_AUD`.
3. Unauthenticated `/api/*` requests get `401 { error: "Unauthenticated" }`; unauthenticated pages redirect to `/auth/denied`.
4. On success the proxy strips any client-supplied `x-user-*` headers and sets verified `x-user-email` / `x-user-name` / `x-user-groups`. Route handlers read these via `getCurrentUser()` / `requireUser()` in `src/lib/auth/session.ts`.
5. Client code uses `apiFetch()` (`src/lib/api-client.ts`) which reloads the page when an Access session has expired (opaque redirect / 401 / non-JSON response), at most once per 15 seconds; a second failure goes to `/auth/denied` instead of looping. A `403` never reloads: the user is signed in but lacks a membership or role, and the reason is shown in a notification.
6. The forwarded identity headers are HMAC-signed with `AUTH_INTERNAL_SECRET`, together with a timestamp (`x-user-ts`), and re-verified in route handlers: a request that somehow bypassed the proxy cannot forge an identity, and a captured header set expires after 5 minutes.
7. Dashboard pages sit in the `src/app/(app)` route group, whose server layout checks workspace membership. A signed-in user with no membership sees a "You don't have access yet" page naming their email, rather than an empty dashboard.

In production the app refuses to boot if `AUTH_PROVIDER=dev`, if `AUTH_PROVIDER` is unknown, if `AUTH_PROVIDER=cloudflare-access` is set explicitly without `CF_ACCESS_TEAM_DOMAIN` / `CF_ACCESS_AUD`, or if `AUTH_INTERNAL_SECRET` is missing or shorter than 32 characters. These checks run at startup (`src/instrumentation.ts`): the process exits with a `[startup] FATAL` message instead of serving 500s. Missing Meta, cron or Inngest settings are logged as `[startup]` warnings.

### Content-Security-Policy

`src/proxy.ts` sets the CSP per request (`src/lib/csp.ts`). Pages get `script-src 'self' 'nonce-<random>' 'strict-dynamic'`: Next.js stamps the nonce on its own scripts and the root layout puts it on the inline theme script, so no inline script without the nonce can run. Styles still allow `'unsafe-inline'` (React `style` attributes can't carry a nonce). API responses get `default-src 'none'`. Nonces need a request, so every page renders on demand (`ƒ` in the build output); for an internal dashboard behind Access that costs nothing noticeable. The other security headers (HSTS, `X-Frame-Options`, …) stay in `next.config.mjs`.

### Cross-site requests (CSRF)

Cloudflare Access sets its `CF_Authorization` cookie with `SameSite=None` by default, so a browser attaches it to requests that other websites start. The proxy therefore refuses any `POST`/`PUT`/`PATCH`/`DELETE` that the browser marks as cross-site (`Sec-Fetch-Site` other than `same-origin`, or a foreign `Origin` from older browsers) with `403` before it authenticates (`src/lib/csrf.ts`). Request bodies must also be `application/json` (`415` otherwise), a content type no other site can send without a CORS preflight, which the app never answers. Reads are not affected, and the public machine endpoints (Meta webhook, Inngest, cron) keep their own signature checks. You can also set the Access application's cookie to `SameSite=Lax` as an extra layer.

### Edge-only mode (`AUTH_PROVIDER=none`)

Set `AUTH_PROVIDER=none` explicitly to run without JWT checking; Cloudflare Access at the edge is then the only login check. (Production with neither `AUTH_PROVIDER` nor the CF variables refuses to boot.) Each request is identified by the `Cf-Access-Authenticated-User-Email` header that Access adds. In production a request **without** that header is refused (401 / `/auth/denied`), because it did not come through Access; set `NONE_USER_EMAIL` only if you deliberately want a fixed fallback identity. Outside production the fallback is `admin@localhost`. A user with no `Membership` row is `ADMIN` of the default workspace, so roles only take effect for emails that have a `Membership`.

> ⚠️ This is only safe when the origin has **no public ingress** (Cloudflare Tunnel). The email header is not cryptographically verified: anyone who can reach the origin directly can claim any email. To turn in-app checking back on, set `CF_ACCESS_TEAM_DOMAIN` + `CF_ACCESS_AUD`.

### Cloudflare-side checklist

1. **Zero Trust → Access → Applications** → add a *Self-hosted* application for the dashboard hostname.
2. **Allow policy**: agency staff emails or your IdP group.
3. **Bypass policies** (separate application entries or path-scoped policies) for *exactly* the public paths — these must mirror `PUBLIC_PATHS`:
   - `/api/webhooks/meta` — verified by Meta's `X-Hub-Signature-256` HMAC (`META_APP_SECRET`)
   - `/api/inngest` — verified by `INNGEST_SIGNING_KEY`
   - `/api/cron/*` — verified by `Authorization: Bearer ${CRON_SECRET}` (or an Access service token)
   - `/api/healthz` — optional; liveness only, returns `{ "status": "ok" }` and no data (the Docker `HEALTHCHECK` calls it on localhost, so a bypass is only needed for external uptime monitors)
4. **WAF**: skip managed challenges for `/api/webhooks/meta` — Meta's servers cannot solve a challenge.
5. **Origin lockdown**: serve the origin through a **Cloudflare Tunnel** (`cloudflared`) so it has no public ingress. Access is only as strong as the origin lockdown.
6. Copy the application **AUD tag** from the Access dashboard into `CF_ACCESS_AUD`, and set `CF_ACCESS_TEAM_DOMAIN` to `<team>.cloudflareaccess.com`.
7. Optional: create a **service token** for the cron caller.

### Environment variables

| Variable | Purpose |
|---|---|
| `AUTH_PROVIDER` | `cloudflare-access`, `none` or `dev`. Unset → production uses `cloudflare-access` if CF vars are set, else `none`; non-production uses `dev` (refused in production) |
| `AUTH_INTERNAL_SECRET` | **Required in production.** ≥ 32 random characters (`openssl rand -hex 32`); HMAC key for forwarded identity headers |
| `NONE_USER_EMAIL` | Opt-in fallback identity for `none` when Cloudflare sends no email header. Unset in production → such requests are refused; outside production defaults to `admin@localhost` |
| `CF_ACCESS_TEAM_DOMAIN` | e.g. `your-team.cloudflareaccess.com` |
| `CF_ACCESS_AUD` | Access application audience tag |
| `DEV_USER_EMAIL` | Identity used by the `dev` provider (default `dev@localhost`) |
| `ENABLE_SIMULATOR` | Set to `true` to allow `/api/webhooks/simulate` in production (default off); always enabled outside production |

### Local development

Cloudflare Access is absent on `localhost`. Set `AUTH_PROVIDER=dev` (or leave it unset — it is the default when `NODE_ENV !== 'production'`) and every request is treated as `DEV_USER_EMAIL`. The dev provider throws if it is ever instantiated in production.

To exercise the real Cloudflare provider locally, set `AUTH_PROVIDER=cloudflare-access` with your team domain and AUD and send a valid `Cf-Access-Jwt-Assertion` header (e.g. via `cloudflared access curl`).

### Workspaces & roles

Authorisation is a `Membership` row joining the verified email to a `Workspace` with a role (`VIEWER` < `MANAGER` < `ADMIN`); there is no user/password table. `requireMembership(minRole)` (`src/lib/auth/workspace.ts`) gates every dashboard route and scopes data to the caller's workspace. The seed creates the `default` workspace (`Demo Agency`, with the fictional client brand Acme Analytics) with `DEV_USER_EMAIL` as `ADMIN`; in non-production the dev identity auto-resolves to that workspace even before seeding. Unknown emails receive `403 { error, code: "no_membership" }` and see a notice asking them to contact an admin; a role that is too low receives `code: "insufficient_role"`.

| Role | Allowed |
|---|---|
| `VIEWER` | Read inbox, insights, analytics, health, settings |
| `MANAGER` | + reply / tone / triage / hide / delete / bulk actions, generate insights, run the simulator |
| `ADMIN` | + update brand voice settings |

Every mutating action writes an `AuditLog` row (`actorEmail`, `action`, `targetType`, `targetId`, `metadata`) via `writeAudit()` in `src/lib/audit.ts`.

---

## Rate Limiting & Abuse Protection

Per-IP rate limiting belongs at the edge with **Cloudflare WAF rate-limiting rules** (Security → WAF → Rate limiting rules). Recommended starting rules for the LLM-backed and write-heavy endpoints:

| Path | Rule | Rationale |
|---|---|---|
| `POST /api/insights/generate` | 10 requests / minute / IP | Each run can call `gpt-4o` plus up to 50 embeddings |
| `POST /api/comments/*/tone` | 30 requests / minute / IP | One `gpt-4o` call per click |
| `POST /api/webhooks/simulate` | 30 requests / minute / IP | Triggers a full pipeline run (`gpt-4o-mini` + embedding) |
| `POST /api/comments/*/reply`, `/visibility`, `DELETE /api/comments/*` | 60 requests / minute / IP | Outbound Meta writes; protects the Graph API budget |
| `POST /api/comments/bulk` | 20 requests / minute / IP | Up to 50 Meta hide calls per request |

Set the action to *Block* (or *Managed Challenge* for browser-facing paths) with a 1-minute period. Do **not** rate-limit `/api/webhooks/meta` below Meta's burst rate, and never apply a challenge to it.

**In-app per-user limits** also apply to `insights.generate`, `comment.tone`, `comment.bulk` and `webhooks.simulate` (`src/lib/rate-limit.ts`). In production they are counted in Postgres (`RateLimitWindow`, one atomic upsert per request, old windows pruned automatically), so they hold across serverless instances and replicas. Set `RATE_LIMIT_STORE=memory` to keep counts in-process instead (the default outside production). If the database is unreachable a request falls back to the in-memory count rather than being blocked.

### Daily OpenAI spend guard

Independently of the edge, the app enforces a **daily OpenAI call budget** (`src/lib/llm-budget.ts`). Every OpenAI-backed path (`triage`, `tone`, `clustering`, `embedding`) calls `assertBudget()` which atomically increments `LlmUsageDay` (UTC day) and throws once the count exceeds `LLM_DAILY_CALL_LIMIT`:

| Variable | Default | Effect |
|---|---|---|
| `LLM_DAILY_CALL_LIMIT` | `500` | Max OpenAI calls per UTC day across all kinds |

When exceeded: triage falls through to the deterministic classifier (logged), tone regeneration returns `429 { error: "Daily AI budget exceeded" }`, clustering uses template synthesis, and embeddings are left empty so the next insights run backfills them (hashed vectors are only used when no API key is configured, and are never mixed with API vectors; `Comment.embeddingModel` records which model produced each vector). If the budget table is unreachable the guard **fails open** with a warning — the budget must never block the ingestion pipeline.

---

## Webhook Endpoints & Simulation

- **Live Webhook Endpoint**: `GET /api/webhooks/meta` (Handshake verification) & `POST /api/webhooks/meta` (Live events). The `X-Hub-Signature-256` HMAC is **always** verified against `META_APP_SECRET`; the handshake requires `META_WEBHOOK_VERIFY_TOKEN` to be set. Neither has a fallback value. Payloads are validated against discriminated `page` / `instagram` zod schemas (`src/lib/validation.ts`) and mapped to pipeline events by the pure `parseMetaWebhookPayload()` in `src/lib/services/meta-webhook-parser.ts` (Facebook feed comments use `value.from.{id,name}`; Instagram uses `value.from.{id,username}`).
- **Parsing verification**: `npm run verify:webhooks` runs `scripts/verify-webhook-parsing.ts` against the fixtures in `src/lib/__fixtures__/meta-webhooks.ts` (FB comment add / remove / brand self-reply, IG comment add / reply / ad comment) and exits non-zero on any mismatch. No test framework is required.
- **PII redaction verification**: `npm run verify:pii` exercises `redactPII()` (`src/lib/pii.ts`) — emails, UK/international phone numbers, @handles and URL query strings. Redaction is applied on the insights/clustering path only (bodies sent to `gpt-4o` for brief synthesis and bodies returned to the evidence drawer); the triage agent deliberately sees the full comment so it can draft a usable reply.
- **Webhook heartbeat**: every signed `POST /api/webhooks/meta` writes a `WebhookEventLog` row. `GET /api/health` and `/api/analytics` derive `webhookStatus` (`HEALTHY` ≤ 60 min / `IDLE` / `NO_TRAFFIC`) and `lastWebhookAt` from it. `processedAt` is stamped only on the direct-exec fallback path; queued (Inngest) batches leave it null.
- **Clustering**: `POST /api/insights/generate` backfills missing embeddings (≤ 50), loads the last 30 days of embedded high-intent comments, clusters them by cosine similarity over the stored pgvector vectors (adaptive threshold, min size 2, max 8 clusters), and passes the *grouped* clusters (redacted sample bodies + tag/category counts) to `gpt-4o`. Without `OPENAI_API_KEY`, a hashed bag-of-words fallback embedding plus template-based synthesis still yields real clusters. Each run replaces all previous briefs atomically.
- **Overrides**: manual priority/category/status changes in the inbox write `TriageOverride` rows (actor = verified user email); `aiOverrideRatePercent` = distinct overridden comments ÷ AI-triaged comments over 30 days.
- **Interactive Simulator**: Accessible via the **"Simulate Webhook"** button in the header or at `POST /api/webhooks/simulate`. Disabled in production unless `ENABLE_SIMULATOR=true`. It calls the ingestion pipeline directly (not the signed webhook route nor the queue — the synchronous result is part of its UX), targets an active Instagram / Facebook account **in the caller's own workspace** with simulator-only post IDs (`sim_post_…`), and its destructive scenarios (`native_reply_sync`, `gdpr_deletion`) only ever touch comments whose `externalCommentId` starts with `sim_`.

---

## Background Queue (Inngest)

The webhook route does not process comments inline. It validates, parses and then `inngest.send()`s one `comment/ingested` event per comment (a single fast HTTP call, well inside Meta's 3-second SLA). Each event carries an `id` derived from the comment, verb and body, so Meta's redeliveries are deduplicated by Inngest for 24 hours. The durable function `process-comment-event` (`src/lib/inngest/functions.ts`, 3 retries) runs the pipeline in `src/lib/workers/comment-pipeline.ts` and is served at `/api/inngest`.

Replies sent from the inbox are posted at most once. A send takes a short claim on the comment (`SendLock`, `src/lib/send-lock.ts`), so a double click, a second tab or a teammate sending at the same moment gets `409` instead of a second public reply; an identical reply within 10 minutes returns the first one. Publishing is never retried after an unclear failure (timeout, dropped connection, Meta 5xx): the app answers `504` and asks the user to check the post first, because Meta may already have published it. Every Graph API call times out after 15 seconds.

The pipeline is idempotent independently of the queue: a duplicate `add` is a no-op, `hide` / `unhide` only change visibility, and an `edited` event re-runs the AI but never overwrites a status, priority or category a person has set. A customer reply in a thread reopens the thread (the inbox lists thread roots), and a brand reply arriving from Meta never overwrites the attribution of a reply sent from this app.

### Local development

Run the Inngest dev server alongside `npm run dev`:

```bash
npx inngest-cli@latest dev -u http://localhost:3005/api/inngest
```

The dev UI is at [http://localhost:8288](http://localhost:8288) and shows every event, run, step and retry. Leave `INNGEST_EVENT_KEY=local` / `INNGEST_SIGNING_KEY=local` in `.env` for local mode.

**Fallback without the dev server:** if `INNGEST_EVENT_KEY` is unset or `local` and `inngest.send()` fails (no dev server listening), the webhook route logs a warning and runs `processCommentEvent()` directly, so demo/offline mode keeps working with zero extra infrastructure. The response body reports `dispatch: "queued"` or `dispatch: "direct"`. In production (a real event key) a send failure is logged as an error and the same direct fallback applies, so comments are never silently dropped.

### Production

Set `INNGEST_EVENT_KEY` and `INNGEST_SIGNING_KEY` from the Inngest dashboard and register the app URL (`https://<host>/api/inngest`). The endpoint is in `PUBLIC_PATHS`, so **it must have a Cloudflare Access Bypass policy** — it is self-verifying: every request from Inngest is signed with `INNGEST_SIGNING_KEY` and rejected otherwise.

**Direct mode:** in production without real keys (unset or `local`), the app runs in `direct` queue mode: events are processed in the webhook request (after the 200, via `waitUntil` on Vercel) with no retries, `/api/inngest` answers `503` explaining this, a warning is logged once, and `GET /api/health` reports `queueMode: "direct"`. It works, but configure Inngest for durability.

---

## Reconciliation Cron (`/api/cron/reconcile`)

Instagram does not emit comment-deletion webhooks, so a comment deleted natively would otherwise persist here indefinitely (a GDPR gap). The reconciliation job checks every active account's non-brand comments from the last 30 days (Instagram first, then Facebook as a safety net for missed `remove` events) with the account's own token, 50 comments per Graph Batch API call, and removes those Meta reports missing. Cascades remove triage and replies, and deleted IDs are scrubbed from `ContentCluster.sampleCommentIds`. In mock/demo mode (no live token) nothing is ever deleted.

**Safety rails.** Meta returns the same error (code 100, subcode 33) for "deleted" and "this token cannot see it", so a token that loses a permission would otherwise look like every comment was deleted. A comment is only hard-deleted when all of these hold:

1. **Canary**: the same token can still read the Page / IG account itself. If not, the account is skipped.
2. **Circuit breaker**: no more than `RECONCILE_MAX_MISSING_RATIO` (default `0.2`) of the account's checked comments came back missing in this run (applied once at least `RECONCILE_MIN_MISSING_FOR_RATIO`, default `5`, are missing). If tripped, nothing is marked or deleted and an error is logged.
3. **Grace period**: the first sighting only sets `Comment.missingSinceAt`, which hides the comment from the inbox; it is deleted on a later run once it has been missing for `RECONCILE_DELETE_GRACE_MINUTES` (default `1440`, 24 hours). If it reappears, the marker is cleared and it shows again.

Token, permission and rate-limit errors count as *unknown* and never lead to deletion.

Returns `{ checked, marked, deleted, restored, clustersScrubbed, errors, mockMode, accounts, durationMs }`; each account entry includes `skippedReason` when the canary failed or the breaker tripped. Per run it checks at most 2,000 comments.

### Auth

`GET` or `POST` with `Authorization: Bearer ${CRON_SECRET}`. Requests are rejected with `401` when `CRON_SECRET` is unset (or still the placeholder) or does not match; the comparison is constant-time. The path is under `/api/cron/` so the proxy lets it through without an identity — **add a Cloudflare Access Bypass policy for `/api/cron/*`**, or alternatively keep Access enforced and call it with an Access **service token** (`CF-Access-Client-Id` / `CF-Access-Client-Secret` headers) *in addition to* the bearer secret.

### Schedule

Every 15 minutes is a sensible default on a server (2,000 checks is about 40 batch calls). Example with cron:

```cron
*/15 * * * * curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://<host>/api/cron/reconcile
```

On Vercel, `vercel.json` already schedules it daily (`17 3 * * *`), which works on every plan; Vercel sends `Authorization: Bearer ${CRON_SECRET}` automatically when the env var is set. Hobby projects cannot run crons more than once a day (the deploy fails), so only tighten the schedule to `*/15 * * * *` on Pro, or call the endpoint from an external scheduler.

Manual run:

```bash
curl -X POST -H "Authorization: Bearer $CRON_SECRET" http://localhost:3005/api/cron/reconcile
```
