import crypto from 'crypto';
import { headers } from 'next/headers';
import type { AuthContext } from './types';
import {
  USER_EMAIL_HEADER,
  USER_NAME_HEADER,
  USER_GROUPS_HEADER,
  USER_PROVIDER_HEADER,
  USER_SIG_HEADER,
  buildUserSigPayload,
  getHeaderSigningSecret,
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
 * Reads the verified identity forwarded by middleware. Only usable inside
 * route handlers / React Server Components (relies on `next/headers`).
 *
 * Throws `UnauthenticatedError` if the header is missing — which can only
 * happen on a public path or if middleware was bypassed.
 */
export function getCurrentUser(): AuthContext {
  const h = headers();
  const email = h.get(USER_EMAIL_HEADER);
  const rawProvider = h.get(USER_PROVIDER_HEADER);
  const presentedSig = h.get(USER_SIG_HEADER);
  if (!email || !rawProvider || !presentedSig) {
    throw new UnauthenticatedError();
  }

  const name = h.get(USER_NAME_HEADER) ?? undefined;
  const rawGroups = h.get(USER_GROUPS_HEADER);

  // Verify middleware HMAC signature so forged x-user-* headers can never be trusted.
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
export function requireUser(): AuthContext {
  return getCurrentUser();
}
