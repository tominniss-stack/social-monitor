/**
 * HMAC-SHA256 signing (Web Crypto) for identity headers forwarded from
 * `src/proxy.ts` to route handlers and server components (`src/lib/auth/session.ts`).
 *
 * Defense-in-depth: even if the proxy were ever bypassed, forged `x-user-*`
 * headers without a valid `x-user-sig` are rejected by `getCurrentUser()`. The
 * signed `x-user-ts` timestamp limits a captured header set to a short window.
 */

export const USER_EMAIL_HEADER = 'x-user-email';
export const USER_NAME_HEADER = 'x-user-name';
export const USER_GROUPS_HEADER = 'x-user-groups';
export const USER_PROVIDER_HEADER = 'x-user-provider';
export const USER_SIG_HEADER = 'x-user-sig';
export const USER_TS_HEADER = 'x-user-ts';

/** How long a signed header set stays valid. It is signed and verified within one request. */
export const USER_SIG_MAX_AGE_SECONDS = 300;

export interface SignedUserHeaderFields {
  email: string;
  provider: string;
  name?: string;
  groups?: string;
  /** Unix seconds when the proxy signed the headers. */
  ts: string;
}

export function buildUserSigPayload(fields: SignedUserHeaderFields): string {
  return [
    fields.email,
    fields.provider,
    fields.name ?? '',
    fields.groups ?? '',
    fields.ts,
  ].join('\0');
}

/** True when `ts` (unix seconds) is within the allowed age, with a little clock skew. */
export function isFreshSignature(ts: string | null, nowMs = Date.now()): boolean {
  if (!ts || !/^\d{9,11}$/.test(ts)) return false;
  const ageSeconds = nowMs / 1000 - Number(ts);
  return ageSeconds <= USER_SIG_MAX_AGE_SECONDS && ageSeconds >= -30;
}

export const MIN_SIGNING_SECRET_LENGTH = 32;

/**
 * Resolves the server-only HMAC key shared between the proxy and route
 * handlers (L-16). Production requires a dedicated AUTH_INTERNAL_SECRET
 * of at least 32 characters (`openssl rand -hex 32`); it is never derived from
 * DATABASE_URL, META_APP_SECRET (known to Meta) or CF_ACCESS_AUD (visible in
 * every user's JWT). Outside production a fixed development key is used when unset.
 */
export function getHeaderSigningSecret(): string {
  const explicit = process.env.AUTH_INTERNAL_SECRET?.trim() ?? '';
  if (explicit.length >= MIN_SIGNING_SECRET_LENGTH) return explicit;
  if (process.env.NODE_ENV !== 'production') {
    return explicit || 'social-monitor-dev-header-signing-secret';
  }
  return '';
}

export async function signUserHeaders(fields: SignedUserHeaderFields): Promise<string> {
  const secret = getHeaderSigningSecret();
  if (!secret) {
    throw new Error(
      `[auth] AUTH_INTERNAL_SECRET must be set to at least ${MIN_SIGNING_SECRET_LENGTH} random characters in production ` +
        '(generate one with `openssl rand -hex 32`).'
    );
  }
  const enc = new TextEncoder();
  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await globalThis.crypto.subtle.sign(
    'HMAC',
    key,
    enc.encode(buildUserSigPayload(fields))
  );
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
