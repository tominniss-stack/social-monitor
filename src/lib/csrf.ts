/**
 * Cross-site request forgery guard for state-changing requests.
 *
 * Cloudflare Access issues `CF_Authorization` with `SameSite=None` by default, so a
 * page on any other site can make the browser send it with a POST (a hidden form,
 * or `fetch(..., { mode: 'no-cors', credentials: 'include' })`), and Access then
 * forwards the request as the signed-in user. The proxy therefore refuses unsafe
 * methods that a browser marks as coming from another origin.
 *
 * - `Sec-Fetch-Site` (sent by every current browser) must be `same-origin`, or
 *   `none` for a request the user started themselves.
 * - Without it (older browsers), an `Origin` header must match the request host.
 * - With neither, the request did not come from a browser page (curl, a script with
 *   its own Access service token): CSRF does not apply, and it still has to
 *   authenticate.
 */

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export interface CsrfRequestInfo {
  method: string;
  secFetchSite: string | null;
  origin: string | null;
  /** Host(s) this request was addressed to: `Host` and, behind a proxy, `X-Forwarded-Host`. */
  hosts: (string | null)[];
}

export function isCrossSiteWrite({ method, secFetchSite, origin, hosts }: CsrfRequestInfo): boolean {
  if (SAFE_METHODS.has(method.toUpperCase())) return false;

  if (secFetchSite) {
    const site = secFetchSite.trim().toLowerCase();
    return site !== 'same-origin' && site !== 'none';
  }

  if (origin) {
    if (origin === 'null') return true; // sandboxed iframes, data: URLs, some redirects
    let originHost: string;
    try {
      originHost = new URL(origin).host.toLowerCase();
    } catch {
      return true;
    }
    const allowed = hosts
      .flatMap((h) => (h ?? '').split(','))
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean);
    return !allowed.includes(originHost);
  }

  return false;
}
