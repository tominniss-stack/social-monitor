import { NextRequest, NextResponse } from 'next/server';
import { getAuthProvider } from '@/lib/auth';
import { isPublicPath } from '@/lib/auth/public-paths';
import { isCrossSiteWrite } from '@/lib/csrf';
import { API_CSP, NONCE_HEADER, generateNonce, pageCsp } from '@/lib/csp';
import {
  USER_EMAIL_HEADER,
  USER_GROUPS_HEADER,
  USER_NAME_HEADER,
  USER_PROVIDER_HEADER,
  USER_SIG_HEADER,
  USER_TS_HEADER,
  signUserHeaders,
} from '@/lib/auth/header-sig';

/**
 * Next.js 16 proxy (formerly middleware). Runs on the Node.js runtime for every
 * request except static assets: verifies identity, forwards it as HMAC-signed
 * `x-user-*` headers, and sets a per-request nonce CSP on pages.
 */
export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|fonts/).*)'],
};

/** Headers that only the proxy may set. Anything arriving from the client is dropped. */
const TRUSTED_HEADERS = [
  USER_EMAIL_HEADER,
  USER_NAME_HEADER,
  USER_GROUPS_HEADER,
  USER_PROVIDER_HEADER,
  USER_SIG_HEADER,
  USER_TS_HEADER,
  NONCE_HEADER,
];

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const isApi = pathname.startsWith('/api/');
  const nonce = isApi ? null : generateNonce();
  const csp = nonce ? pageCsp(nonce) : API_CSP;

  const withCsp = <T extends NextResponse>(res: T): T => {
    res.headers.set('Content-Security-Policy', csp);
    return res;
  };
  const forward = (headers: Headers) => {
    if (nonce) {
      headers.set(NONCE_HEADER, nonce);
      headers.set('Content-Security-Policy', csp);
    }
    return withCsp(NextResponse.next({ request: { headers } }));
  };

  const headers = new Headers(req.headers);
  for (const h of TRUSTED_HEADERS) headers.delete(h);

  // Public paths self-verify (HMAC / Inngest signing key / CRON_SECRET) and never see an identity.
  if (isPublicPath(pathname)) return forward(headers);

  // Browsers attach the Access cookie to cross-site POSTs (SameSite=None by default),
  // so refuse writes another site started before they can act as the signed-in user.
  if (
    isCrossSiteWrite({
      method: req.method,
      secFetchSite: req.headers.get('sec-fetch-site'),
      origin: req.headers.get('origin'),
      hosts: [req.headers.get('host'), req.headers.get('x-forwarded-host')],
    })
  ) {
    return withCsp(NextResponse.json({ error: 'Cross-site request blocked' }, { status: 403 }));
  }

  const provider = getAuthProvider();
  const ctx = await provider.authenticate(req);

  if (!ctx) {
    if (isApi) return withCsp(NextResponse.json({ error: 'Unauthenticated' }, { status: 401 }));
    const login = provider.loginUrl?.(req);
    return NextResponse.redirect(new URL(login ?? '/auth/denied', req.url));
  }

  const groupsStr = ctx.groups?.length ? ctx.groups.join(',') : '';
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = await signUserHeaders({ email: ctx.email, provider: ctx.provider, name: ctx.name ?? '', groups: groupsStr, ts });
  headers.set(USER_EMAIL_HEADER, ctx.email);
  headers.set(USER_PROVIDER_HEADER, ctx.provider);
  if (ctx.name) headers.set(USER_NAME_HEADER, ctx.name);
  if (groupsStr) headers.set(USER_GROUPS_HEADER, groupsStr);
  headers.set(USER_TS_HEADER, ts);
  headers.set(USER_SIG_HEADER, sig);

  return forward(headers);
}
