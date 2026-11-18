import type { AuthProvider } from './types';
import { CloudflareAccessProvider } from './providers/cloudflare-access';
import { DevAuthProvider } from './providers/dev';
import { NoAuthProvider } from './providers/none';

export type { AuthContext, AuthProvider } from './types';
export { PUBLIC_PATHS, isPublicPath } from './public-paths';

const isProduction = process.env.NODE_ENV === 'production';

const hasCfAccessConfig =
  Boolean(process.env.CF_ACCESS_TEAM_DOMAIN?.trim()) && Boolean(process.env.CF_ACCESS_AUD?.trim());

/**
 * Provider selection:
 *  - AUTH_PROVIDER set explicitly → use it.
 *  - Otherwise in production → "cloudflare-access" if CF_ACCESS_TEAM_DOMAIN + CF_ACCESS_AUD
 *    are set, else "none" (trust the Cloudflare Access edge, no in-app verification).
 *  - Otherwise (local dev) → "dev".
 */
const providerId: string =
  process.env.AUTH_PROVIDER?.trim() ||
  (isProduction ? (hasCfAccessConfig ? 'cloudflare-access' : 'none') : 'dev');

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
