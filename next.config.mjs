/**
 * Security headers (D-21 / SEC-12).
 *
 * The Content-Security-Policy is not set here: `src/proxy.ts` sets it per
 * request so pages get a fresh script nonce (see `src/lib/csp.ts`), and API
 * responses get a policy that allows nothing.
 */
const securityHeaders = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  // Ignored by browsers over plain HTTP, so harmless for local dev.
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Standalone output lets the Docker image ship only the minimal server bundle (no full node_modules).
  // Vercel ignores this setting and uses its own output format.
  output: 'standalone',
  poweredByHeader: false,
  // The app renders plain <img> tags (Meta CDN URLs expire, so caching them is pointless) and never
  // uses next/image. Keeping the optimiser off means /_next/image serves nothing.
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
