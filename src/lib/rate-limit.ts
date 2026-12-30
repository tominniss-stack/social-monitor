import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

/**
 * Per-user rate limiting for expensive authenticated routes (LLM calls, Meta
 * writes). Complements Cloudflare edge rate limiting.
 *
 * Two stores, chosen by `RATE_LIMIT_STORE`:
 * - `database` (default in production): a fixed-window counter in Postgres,
 *   incremented atomically, so the limit holds across serverless instances and
 *   replicas (Vercel, several containers).
 * - `memory` (default elsewhere): a per-process sliding window.
 *
 * If the database is unreachable the check falls back to memory for that
 * request rather than blocking the user.
 */

export interface RateLimitOptions {
  /** Logical route/bucket name, e.g. "insights.generate". */
  bucket: string;
  /** Caller key, e.g. authenticated user email. */
  key: string;
  /** Maximum allowed requests within `windowMs`. */
  limit: number;
  /** Window length in milliseconds. */
  windowMs: number;
}

type Store = 'database' | 'memory';

export function rateLimitStore(env: NodeJS.ProcessEnv = process.env): Store {
  const v = env.RATE_LIMIT_STORE?.trim().toLowerCase();
  if (v === 'memory' || v === 'database') return v;
  return env.NODE_ENV === 'production' ? 'database' : 'memory';
}

function tooMany(retryAfterSec: number): NextResponse {
  return NextResponse.json(
    { error: 'Too many requests. Please slow down and try again shortly.' },
    { status: 429, headers: { 'Retry-After': String(Math.max(1, retryAfterSec)) } }
  );
}

// ---------------------------------------------------------------- memory store

const buckets = new Map<string, number[]>();
let lastPrune = 0;

function pruneMemory(now: number): void {
  if (now - lastPrune < 60_000) return;
  lastPrune = now;
  const cutoff = now - 10 * 60_000;
  buckets.forEach((ts, key) => {
    const live = ts.filter((t) => t > cutoff);
    if (live.length === 0) buckets.delete(key);
    else buckets.set(key, live);
  });
}

function checkMemory(id: string, opts: RateLimitOptions, now: number): NextResponse | null {
  pruneMemory(now);
  const cutoff = now - opts.windowMs;
  const timestamps = (buckets.get(id) ?? []).filter((t) => t > cutoff);
  if (timestamps.length >= opts.limit) {
    buckets.set(id, timestamps);
    const oldest = timestamps[0] ?? now;
    return tooMany(Math.ceil((oldest + opts.windowMs - now) / 1000));
  }
  timestamps.push(now);
  buckets.set(id, timestamps);
  return null;
}

// ---------------------------------------------------------------- database store

let lastDbPrune = 0;

async function checkDatabase(id: string, opts: RateLimitOptions, now: number): Promise<NextResponse | null> {
  const windowStart = new Date(Math.floor(now / opts.windowMs) * opts.windowMs);
  const rows = await prisma.$queryRaw<Array<{ count: number }>>`
    INSERT INTO "RateLimitWindow" ("key", "windowStart", "count")
    VALUES (${id}, ${windowStart}, 1)
    ON CONFLICT ("key", "windowStart") DO UPDATE SET "count" = "RateLimitWindow"."count" + 1
    RETURNING "count"
  `;
  const count = Number(rows[0]?.count ?? 1);

  // Lazy cleanup, at most once a minute per instance.
  if (now - lastDbPrune > 60_000) {
    lastDbPrune = now;
    prisma.rateLimitWindow
      .deleteMany({ where: { windowStart: { lt: new Date(now - 24 * 60 * 60_000) } } })
      .catch(() => {});
  }

  if (count > opts.limit) {
    return tooMany(Math.ceil((windowStart.getTime() + opts.windowMs - now) / 1000));
  }
  return null;
}

// ---------------------------------------------------------------- public API

/**
 * Checks and records one request. Returns a `429 Too Many Requests` response
 * (with `Retry-After`) if the caller has exceeded the limit, or `null` if allowed.
 */
export async function checkRateLimit(opts: RateLimitOptions): Promise<NextResponse | null> {
  const now = Date.now();
  const id = `${opts.bucket}:${opts.key.toLowerCase()}`;
  if (rateLimitStore() === 'database') {
    try {
      return await checkDatabase(id, opts, now);
    } catch (err) {
      console.warn('[rate-limit] Database store unavailable, using the in-memory limit for this request:', err instanceof Error ? err.message : err);
    }
  }
  return checkMemory(id, opts, now);
}
