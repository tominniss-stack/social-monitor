/**
 * Security headers (D-21 / SEC-12).
 *
 * CSP note: `script-src 'unsafe-inline'` is required today by the inline theme
 * bootstrap script in `src/app/layout.tsx` and by Next.js App Router hydration
 * payloads, which are inline without a nonce. Tightening this to a per-request
 * nonce (middleware-generated, passed via `next/headers`) is a planned future
 * hardening step; everything else is locked to self-origin.
 */
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  // Avatars / media come from Meta's CDNs in live mode and Unsplash in demo data.
  "img-src 'self' data: https://images.unsplash.com https://*.fbcdn.net https://*.cdninstagram.com",
  "font-src 'self'",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

const securityHeaders = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  // Ignored by browsers over plain HTTP, so harmless for local dev.
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
  { key: 'Content-Security-Policy', value: CONTENT_SECURITY_POLICY },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Standalone output lets the Docker image ship only the minimal server bundle (no full node_modules).
  // Vercel ignores this setting and uses its own output format.
  output: 'standalone',
  poweredByHeader: false,
  // The app renders plain <img> tags and never uses next/image. Disabling the optimiser
  // removes the unauthenticated /_next/image endpoint (excluded from the middleware
  // matcher), which carries several open Next 14 advisories, until the Next 15/16 upgrade.
  images: { unoptimized: true },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
