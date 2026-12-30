import type { NextRequest } from 'next/server';
import type { AuthContext, AuthProvider } from '../types';

/** Set by Cloudflare Access on every request it lets through. Informational only. */
const CF_EMAIL_HEADER = 'cf-access-authenticated-user-email';

/**
 * "No app-level auth" provider: admits every request that came through Cloudflare Access.
 *
 * Intended for deployments where Cloudflare Access (or another edge gateway)
 * is the ONLY gate. This is only safe when the origin is unreachable except
 * through Cloudflare (e.g. a Cloudflare Tunnel with no public ingress).
 *
 * Identity: Cloudflare Access sets `Cf-Access-Authenticated-User-Email` on every
 * request it lets through, and that is used as the identity. The header is NOT
 * cryptographically verified (use AUTH_PROVIDER=cloudflare-access for that).
 *
 * Missing header (L-13): in production a request without it did not come through
 * Access (e.g. a direct hit on the origin), so it is refused, unless NONE_USER_EMAIL
 * is set explicitly to opt in to a fixed fallback identity. Outside production the
 * fallback defaults to admin@localhost.
 */
export class NoAuthProvider implements AuthProvider {
  readonly id = 'none' as const;

  private readonly fallbackEmail: string | null;
  private warnedMissingHeader = false;

  constructor() {
    const configured = (process.env.NONE_USER_EMAIL ?? '').trim().toLowerCase();
    this.fallbackEmail = configured || (process.env.NODE_ENV === 'production' ? null : 'admin@localhost');
  }

  async authenticate(req: NextRequest): Promise<AuthContext | null> {
    const edgeEmail = req.headers.get(CF_EMAIL_HEADER)?.trim().toLowerCase();
    if (edgeEmail) {
      return { email: edgeEmail, provider: this.id };
    }
    if (!this.fallbackEmail) {
      if (!this.warnedMissingHeader) {
        this.warnedMissingHeader = true;
        console.warn(
          `[auth] AUTH_PROVIDER=none: request without ${CF_EMAIL_HEADER} refused. ` +
            'It did not come through Cloudflare Access. Set NONE_USER_EMAIL to allow a fixed fallback identity.'
        );
      }
      return null;
    }
    return { email: this.fallbackEmail, name: 'Edge-authenticated user', provider: this.id };
  }
}
