// Preloaded with NODE_OPTIONS=--require so outbound calls to Meta / OpenAI / Cloudflare
// land on the local mock server instead of the real services.
const MOCK = `http://127.0.0.1:${process.env.MOCK_PORT || 4599}`;
const HOSTS = ['graph.facebook.com', 'api.openai.com'];
const realFetch = globalThis.fetch;

globalThis.fetch = async function redirectedFetch(input, init) {
  let urlStr = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  try {
    const u = new URL(urlStr);
    if (HOSTS.includes(u.hostname) || u.hostname.endsWith('.cloudflareaccess.com')) {
      const target = `${MOCK}${u.pathname}${u.search}`;
      const headers = new Headers(init?.headers || (typeof input === 'object' && 'headers' in input ? input.headers : undefined));
      headers.set('x-original-host', u.hostname);
      if (typeof input === 'object' && !(input instanceof URL) && !init) {
        return realFetch(target, { method: input.method, headers, body: input.body, duplex: 'half' });
      }
      return realFetch(target, { ...init, headers });
    }
  } catch {}
  return realFetch(input, init);
};
