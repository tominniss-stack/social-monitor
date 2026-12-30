import type { AuthProvider } from './types';
import { CloudflareAccessProvider } from './providers/cloudflare-access';
import { DevAuthProvider } from './providers/dev';
import { NoAuthProvider } from './providers/none';
import { getHeaderSigningSecret, MIN_SIGNING_SECRET_LENGTH } from './header-sig';

export type { AuthContext, AuthProvider } from './types';
export { PUBLIC_PATHS, isPublicPath } from './public-paths';

const isProduction = process.env.NODE_ENV === 'production';

const hasCfAccessConfig =
  Boolean(process.env.CF_ACCESS_TEAM_DOMAIN?.trim()) && Boolean(process.env.CF_ACCESS_AUD?.trim());

/**
 * Provider selection (fail-closed in production):
 *  - AUTH_PROVIDER set explicitly → use it ("dev" is forbidden in production).
 *  - Otherwise in production → "cloudflare-access" if CF_ACCESS_TEAM_DOMAIN + CF_ACCESS_AUD
 *    are set; if neither is set, throw at startup rather than silently failing open.
 *  - Otherwise (local dev) → "dev".
 */
const explicitProvider = process.env.AUTH_PROVIDER?.trim();
if (isProduction && !explicitProvider && !hasCfAccessConfig) {
  throw new Error(
    '[auth] Production requires CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD (recommended), ' +
      'or an explicit AUTH_PROVIDER=none when the origin is strictly private behind Cloudflare Tunnel.'
  );
}

// L-16: the identity-header HMAC key must be a dedicated secret in production. Checked at
// startup (not during `next build`, which has no runtime secrets) so a missing key fails
// loudly instead of turning every request into a 500.
if (isProduction && process.env.NEXT_PHASE !== 'phase-production-build' && !getHeaderSigningSecret()) {
  throw new Error(
    `[auth] AUTH_INTERNAL_SECRET is required in production (at least ${MIN_SIGNING_SECRET_LENGTH} random characters; ` +
      'generate with `openssl rand -hex 32`). It signs the identity headers middleware forwards to route handlers.'
  );
}

const providerId: string = explicitProvider || (isProduction ? 'cloudflare-access' : 'dev');

// The dev provider is still refused in production.
if (isProduction && providerId === 'dev') {
  throw new Error('[auth] AUTH_PROVIDER=dev is forbidden in production');
}

function createProvider(id: string): AuthProvider {
  switch (id) {
    case 'cloudflare-access':
      // Constructor throws if CF_ACCESS_TEAM_DOMAIN / CF_ACCESS_AUD are missing.
      return new CloudflareAccessProvider();
    case 'none':
      console.warn(
        '[auth] AUTH_PROVIDER=none — in-app authentication is DISABLED. ' +
          'The origin must only be reachable through Cloudflare Access (e.g. via Cloudflare Tunnel).'
      );
      return new NoAuthProvider();
    case 'dev':
      // Constructor throws in production.
      return new DevAuthProvider();
    // case 'authjs':
    //   return new AuthJsProvider(); // see providers/authjs.ts.example
    default:
      throw new Error(
        `[auth] Unknown AUTH_PROVIDER "${id}" (expected "cloudflare-access", "none" or "dev")`
      );
  }
}

// Instantiated eagerly at module load so misconfiguration surfaces immediately
// rather than on the first request.
const provider: AuthProvider = createProvider(providerId);

export function getAuthProvider(): AuthProvider {
  return provider;
}
