import { NextResponse } from 'next/server';

/**
 * Lightweight in-memory sliding-window rate limiter for authenticated API
 * routes. Complements Cloudflare edge rate limiting and protects expensive
 * LLM / Meta Graph routes from per-user bursts.
 *
 * Note: per-process store. If horizontally scaled behind multiple replicas,
 * swap the backing Map for Redis / Upstash while keeping the same interface.
 */

interface Bucket {
  timestamps: number[];
}

const buckets = new Map<string, Bucket>();
let lastPrune = 0;

function pruneExpired(now: number, maxWindowMs: number): void {
  if (now - lastPrune < 60_000) return;
  lastPrune = now;
  const cutoff = now - maxWindowMs;
  buckets.forEach((bucket, key) => {
    bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);
    if (bucket.timestamps.length === 0) buckets.delete(key);
  });
}

export interface RateLimitOptions {
  /** Logical route/bucket name, e.g. "insights.generate". */
  bucket: string;
  /** Caller key, e.g. authenticated user email. */
  key: string;
  /** Maximum allowed requests within `windowMs`. */
  limit: number;
  /** Sliding window length in milliseconds. */
  windowMs: number;
}

/**
 * Checks and records one request. Returns a `429 Too Many Requests` response
 * (with `Retry-After`) if the caller has exceeded the limit, or `null` if allowed.
 */
export function checkRateLimit(opts: RateLimitOptions): NextResponse | null {
  const now = Date.now();
  pruneExpired(now, Math.max(opts.windowMs, 10 * 60_000));

  const id = `${opts.bucket}:${opts.key.toLowerCase()}`;
  const cutoff = now - opts.windowMs;
  const bucket = buckets.get(id) ?? { timestamps: [] };
  bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);

  if (bucket.timestamps.length >= opts.limit) {
    const oldest = bucket.timestamps[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + opts.windowMs - now) / 1000));
    buckets.set(id, bucket);
    return NextResponse.json(
      { error: 'Too many requests. Please slow down and try again shortly.' },
      { status: 429, headers: { 'Retry-After': String(retryAfterSec) } }
    );
  }

  bucket.timestamps.push(now);
  buckets.set(id, bucket);
  return null;
}
