import crypto from 'crypto';
import { headers } from 'next/headers';
import type { AuthContext } from './types';
import {
  USER_EMAIL_HEADER,
  USER_NAME_HEADER,
  USER_GROUPS_HEADER,
  USER_PROVIDER_HEADER,
  USER_SIG_HEADER,
  USER_TS_HEADER,
  buildUserSigPayload,
  getHeaderSigningSecret,
  isFreshSignature,
} from './header-sig';

export { USER_EMAIL_HEADER, USER_NAME_HEADER, USER_GROUPS_HEADER, USER_PROVIDER_HEADER };

export class UnauthenticatedError extends Error {
  readonly status = 401;
  constructor(message = 'Unauthenticated') {
    super(message);
    this.name = 'UnauthenticatedError';
  }
}

const PROVIDERS: ReadonlyArray<AuthContext['provider']> = ['cloudflare-access', 'dev', 'authjs', 'none'];

function toProvider(value: string | null): AuthContext['provider'] {
  return (PROVIDERS as ReadonlyArray<string>).includes(value ?? '')
    ? (value as AuthContext['provider'])
    : 'cloudflare-access';
}

/**
 * Reads the verified identity forwarded by the proxy. Only usable inside
 * route handlers / React Server Components (relies on `next/headers`).
 *
 * Throws `UnauthenticatedError` if the headers are missing, stale or forged,
 * which can only happen on a public path or if the proxy was bypassed.
 */
export async function getCurrentUser(): Promise<AuthContext> {
  const h = await headers();
  const email = h.get(USER_EMAIL_HEADER);
  const rawProvider = h.get(USER_PROVIDER_HEADER);
  const presentedSig = h.get(USER_SIG_HEADER);
  const ts = h.get(USER_TS_HEADER);
  if (!email || !rawProvider || !presentedSig || !ts || !isFreshSignature(ts)) {
    throw new UnauthenticatedError();
  }

  const name = h.get(USER_NAME_HEADER) ?? undefined;
  const rawGroups = h.get(USER_GROUPS_HEADER);

  // Verify the proxy's HMAC signature so forged x-user-* headers can never be trusted.
  const secret = getHeaderSigningSecret();
  if (!secret) {
    throw new UnauthenticatedError();
  }
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(
      buildUserSigPayload({
        email,
        provider: rawProvider,
        name: name ?? '',
        groups: rawGroups ?? '',
        ts,
      }),
      'utf8'
    )
    .digest('hex');

  const presentedBuf = Buffer.from(presentedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (presentedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(presentedBuf, expectedBuf)) {
    throw new UnauthenticatedError();
  }

  const provider = toProvider(rawProvider);
  if (process.env.NODE_ENV === 'production' && provider === 'dev') {
    throw new UnauthenticatedError();
  }

  const groups = rawGroups
    ? rawGroups
        .split(',')
        .map((g) => g.trim())
        .filter(Boolean)
    : undefined;

  return {
    email,
    name,
    groups,
    provider,
  };
}

/** Alias used by mutating routes — makes intent explicit at call sites. */
export function requireUser(): Promise<AuthContext> {
  return getCurrentUser();
}
