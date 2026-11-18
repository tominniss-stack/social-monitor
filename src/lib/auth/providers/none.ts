import type { NextRequest } from 'next/server';
import type { AuthContext, AuthProvider } from '../types';

/** Set by Cloudflare Access on every request it lets through. Informational only. */
const CF_EMAIL_HEADER = 'cf-access-authenticated-user-email';

/**
 * "No app-level auth" provider. Every request is admitted.
 *
 * Intended for deployments where Cloudflare Access (or another edge gateway)
 * is the ONLY gate. This is only safe when the origin is unreachable except
 * through Cloudflare (e.g. a Cloudflare Tunnel with no public ingress).
 *
 * Identity: if Cloudflare forwards `Cf-Access-Authenticated-User-Email` it is
 * used for audit attribution; otherwise a fixed fallback identity is used.
 * The header is NOT verified — it is attribution, not authorisation.
 */
export class NoAuthProvider implements AuthProvider {
  readonly id = 'none' as const;

  private readonly fallbackEmail: string;

  constructor() {
    this.fallbackEmail = (process.env.NONE_USER_EMAIL ?? '').trim().toLowerCase() || 'admin@localhost';
  }

  async authenticate(req: NextRequest): Promise<AuthContext | null> {
    const edgeEmail = req.headers.get(CF_EMAIL_HEADER)?.trim().toLowerCase();
    return {
      email: edgeEmail || this.fallbackEmail,
      name: edgeEmail ? undefined : 'Edge-authenticated user',
      provider: this.id,
    };
  }
}
