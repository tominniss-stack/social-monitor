/**
 * Content-Security-Policy values, set per request by `src/proxy.ts`.
 *
 * Pages get a fresh nonce on every request. Next.js reads `'nonce-…'` from the
 * request's CSP header while rendering and stamps it on its own scripts; the
 * root layout reads `x-nonce` for the inline theme script. `'strict-dynamic'`
 * lets those nonced scripts load the chunks they need, so `'unsafe-inline'` is
 * no longer allowed for scripts.
 *
 * Styles keep `'unsafe-inline'`: React `style={…}` attributes cannot carry a
 * nonce, and style injection is far lower risk than script injection.
 */
export const NONCE_HEADER = 'x-nonce';

const IMG_SRC = "img-src 'self' data: https://images.unsplash.com https://*.fbcdn.net https://*.cdninstagram.com";

export function pageCsp(nonce: string, isDev = process.env.NODE_ENV !== 'production'): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    IMG_SRC,
    "font-src 'self'",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; ');
}

/** JSON / webhook responses never render HTML, so they allow nothing. */
export const API_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'";

export function generateNonce(): string {
  return Buffer.from(globalThis.crypto.randomUUID()).toString('base64');
}
