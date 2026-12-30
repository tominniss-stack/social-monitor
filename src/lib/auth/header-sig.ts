/**
 * Edge-compatible HMAC-SHA256 signing for identity headers forwarded from
 * `src/middleware.ts` to Node.js route handlers (`src/lib/auth/session.ts`).
 *
 * Defense-in-depth: even if middleware were ever bypassed, forged `x-user-*`
 * headers without a valid `x-user-sig` are rejected by `getCurrentUser()`.
 */

export const USER_EMAIL_HEADER = 'x-user-email';
export const USER_NAME_HEADER = 'x-user-name';
export const USER_GROUPS_HEADER = 'x-user-groups';
export const USER_PROVIDER_HEADER = 'x-user-provider';
export const USER_SIG_HEADER = 'x-user-sig';

export interface SignedUserHeaderFields {
  email: string;
  provider: string;
  name?: string;
  groups?: string;
}

export function buildUserSigPayload(fields: SignedUserHeaderFields): string {
  return [
    fields.email,
    fields.provider,
    fields.name ?? '',
    fields.groups ?? '',
  ].join('\0');
}

export const MIN_SIGNING_SECRET_LENGTH = 32;

/**
 * Resolves the server-only HMAC key shared between Edge middleware and Node
 * route handlers (L-16). Production requires a dedicated AUTH_INTERNAL_SECRET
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
