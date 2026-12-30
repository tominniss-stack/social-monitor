import { NextResponse } from 'next/server';
import { MetaGraphError, MetaRateLimitCooldownError } from './meta-graph';

/**
 * Maps Meta Graph failures to user-safe HTTP responses (M-6):
 *  - rate-limit cooldown → 503 with Retry-After, so the UI can say "try again in N s";
 *  - any other Graph error → 502 with a short, non-sensitive explanation.
 * Returns null for anything that is not a Meta error (caller falls back to 500).
 */
export function metaErrorResponse(err: unknown): NextResponse | null {
  if (err instanceof MetaRateLimitCooldownError) {
    const retryAfterSec = Math.max(1, Math.ceil((err.cooldownUntil - Date.now()) / 1000));
    return NextResponse.json(
      {
        error: `Meta rate limit reached. Try again in about ${retryAfterSec} seconds.`,
        code: 'META_RATE_LIMITED',
        retryAfterSeconds: retryAfterSec,
      },
      { status: 503, headers: { 'Retry-After': String(retryAfterSec) } }
    );
  }

  if (err instanceof MetaGraphError) {
    console.warn('[Meta] Graph request failed:', err.message);
    return NextResponse.json(
      { error: describeGraphError(err), code: 'META_API_ERROR', metaCode: err.code ?? null },
      { status: 502 }
    );
  }

  return null;
}

function describeGraphError(err: MetaGraphError): string {
  if (err.code === 190) return 'Meta rejected the access token for this account. Reconnect the account in Settings.';
  if (err.code === 10 || (typeof err.code === 'number' && err.code >= 200 && err.code < 300)) {
    return 'The Meta token for this account is missing a required permission.';
  }
  if (err.code === 4 || err.code === 17 || err.code === 32 || err.code === 613 || err.status === 429) {
    return 'Meta is throttling requests for this account. Try again shortly.';
  }
  if (err.looksMissing) return 'Meta reports this comment no longer exists or is not visible to this account.';
  return 'Meta could not complete the request. Try again, or check the account connection in Settings.';
}
