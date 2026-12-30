// Local stand-in for graph.facebook.com, api.openai.com and a Cloudflare Access JWKS.
// Records every request to $E2E_WORK_DIR/requests.jsonl so the suites can inspect exactly what the app sends.
// Started by e2e/run.sh; never contacts the real services.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.MOCK_PORT || 4599);
const WORK = process.env.E2E_WORK_DIR || path.join(require('os').tmpdir(), 'comment-desk-e2e');
fs.mkdirSync(WORK, { recursive: true });
const LOG = path.join(WORK, 'requests.jsonl');
fs.writeFileSync(LOG, '');

// Behaviour switches, changed via POST /__control {key: value}
const state = {
  commentLookup: 'exists', // exists | missing_perm | gone | invalid_token
  postLookup: 'ok', // ok | dark (first fetch fails, effective_object_story_id resolves)
  openai: 'ok', // ok | 401 | 500
  graphUsage: 0, // percent reported in x-app-usage
  canary: 'ok', // ok | fail  — account self-lookup used by reconcile
  missingIds: [], // comment ids that the batch lookup reports as gone
  replyStatus: 200, // 200 | 500 — answer to publishing a reply (500 = Meta outage after the fact)
};

function lookupResult(id) {
  const missing = { code: 400, body: JSON.stringify({ error: { message: `Unsupported get request. Object with ID '${id}' does not exist, cannot be loaded due to missing permissions, or does not support this operation.`, type: 'GraphMethodException', code: 100, error_subcode: 33 } }) };
  if (state.commentLookup === 'invalid_token') return { code: 400, body: JSON.stringify({ error: { message: 'Session has expired', type: 'OAuthException', code: 190 } }) };
  if (state.commentLookup === 'missing_perm' || state.commentLookup === 'gone' || state.missingIds.includes(id)) return missing;
  return { code: 200, body: JSON.stringify({ id }) };
}

// RSA key for Cloudflare Access JWT tests
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'audit-kid', alg: 'RS256', use: 'sig' };
fs.writeFileSync(path.join(WORK, 'jwt-private.pem'), privateKey.export({ type: 'pkcs8', format: 'pem' }));

function record(entry) {
  fs.appendFileSync(LOG, JSON.stringify(entry) + '\n');
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

function graphError(res, status, code, subcode, message, type = 'GraphMethodException') {
  send(res, status, { error: { message, type, code, error_subcode: subcode, fbtrace_id: 'AuditTrace' } });
}

function vector(seed) {
  const v = new Array(1536).fill(0).map((_, i) => Math.sin(i * 0.37 + seed));
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  return v.map((x) => x / n);
}

function triageObject(text) {
  const t = (text || '').toLowerCase();
  if (t.includes('pric')) {
    return { priority: 'P1_CRITICAL', category: 'LEAD_ENQUIRY', sentiment: 'POSITIVE', requiresHumanReply: true, escalate: false,
      reasoning: 'Mock LLM: pricing enquiry.', extractedTopicTags: ['pricing'], draftReply: 'Mock LLM draft: happy to share pricing.' };
  }
  return { priority: 'P2_HIGH', category: 'PRODUCT_QUESTION', sentiment: 'NEUTRAL', requiresHumanReply: true, escalate: false,
    reasoning: 'Mock LLM: product question.', extractedTopicTags: ['product'], draftReply: 'Mock LLM draft: great question.' };
}

function responsesPayload(outputText) {
  return {
    id: 'resp_audit', object: 'response', created_at: Math.floor(Date.now() / 1000), status: 'completed', model: 'gpt-mock',
    output: [{ type: 'message', id: 'msg_audit', status: 'completed', role: 'assistant',
      content: [{ type: 'output_text', text: outputText, annotations: [] }] }],
    usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20 },
  };
}

const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    const host = req.headers['x-original-host'] || 'direct';
    let parsed = null;
    try { parsed = body ? JSON.parse(body) : null; } catch {
      parsed = (req.headers['content-type'] || '').includes('x-www-form-urlencoded') ? Object.fromEntries(new URLSearchParams(body)) : body;
    }
    record({ t: Date.now(), host, method: req.method, path: url.pathname, query: url.search,
      hasAuth: Boolean(req.headers.authorization), authPrefix: (req.headers.authorization || '').slice(0, 14), body: parsed });

    // ---- control
    if (url.pathname === '/__control') {
      Object.assign(state, parsed || {});
      return send(res, 200, state);
    }

    // ---- Cloudflare Access JWKS
    if (url.pathname === '/cdn-cgi/access/certs') {
      return send(res, 200, { keys: [jwk] });
    }

    // ---- OpenAI
    if (url.pathname.startsWith('/v1/')) {
      if (state.openai === '401') return send(res, 401, { error: { message: 'Incorrect API key provided', type: 'invalid_request_error', code: 'invalid_api_key' } });
      if (state.openai === '500') return send(res, 500, { error: { message: 'mock outage', type: 'server_error' } });
      if (url.pathname === '/v1/embeddings') {
        const seed = (parsed && parsed.input ? parsed.input.length : 1) % 7;
        return send(res, 200, { object: 'list', data: [{ object: 'embedding', index: 0, embedding: vector(seed) }], model: 'text-embedding-3-small', usage: { prompt_tokens: 5, total_tokens: 5 } });
      }
      if (url.pathname === '/v1/responses') {
        const fmt = parsed && parsed.text && parsed.text.format;
        if (fmt && fmt.type === 'json_schema') {
          const props = Object.keys((fmt.schema && fmt.schema.properties) || {});
          if (props.includes('briefs')) {
            return send(res, 200, responsesPayload(JSON.stringify({ briefs: [{ clusterIndex: 0, themeTitle: 'Mock LLM theme', summaryInsight: 'Mock LLM insight about the cluster.', suggestedContentAngle: 'Mock LLM angle for a new post.', recommendedFormats: ['IG Carousel'] }] })));
          }
          const input = JSON.stringify(parsed.input || '');
          return send(res, 200, responsesPayload(JSON.stringify(triageObject(input))));
        }
        return send(res, 200, responsesPayload('Mock LLM rewritten draft.'));
      }
      return send(res, 404, { error: { message: 'mock: unknown openai path' } });
    }

    // ---- Meta Graph Batch API (POST https://graph.facebook.com/ with batch=[...])
    if (url.pathname === '/' && req.method === 'POST' && parsed && parsed.batch) {
      const items = JSON.parse(parsed.batch);
      const out = items.map((it) => {
        const id = decodeURIComponent(it.relative_url.split('?')[0].split('/').pop());
        return lookupResult(id);
      });
      return send(res, 200, out, { 'x-app-usage': JSON.stringify({ call_count: state.graphUsage, total_time: 1, total_cputime: 1 }) });
    }

    // ---- Meta Graph
    const m = url.pathname.match(/^\/(v\d+\.\d+)\/(.+)$/);
    if (m) {
      const usageHeader = { 'x-app-usage': JSON.stringify({ call_count: state.graphUsage, total_time: 1, total_cputime: 1 }) };
      const rest = m[2];
      const parts = rest.split('/');
      const id = decodeURIComponent(parts[0]);
      const fields = url.searchParams.get('fields') || '';

      if (state.commentLookup === 'invalid_token' && req.method === 'GET') {
        return graphError(res, 400, 190, 463, 'Error validating access token: Session has expired', 'OAuthException');
      }
      if (id === 'me') return send(res, 200, { id: '100200300' }, usageHeader);

      if (req.method === 'DELETE') return send(res, 200, { success: true }, usageHeader);
      if (req.method === 'POST' && (parts[1] === 'comments' || parts[1] === 'replies')) {
        if (state.replyStatus === 500) return graphError(res, 500, 2, null, 'An unexpected error has occurred. Please retry your request later.', 'OAuthException');
        return send(res, 200, { id: `graph_reply_${Date.now()}` }, usageHeader);
      }
      if (req.method === 'POST') return send(res, 200, { success: true }, usageHeader);

      // GET object
      if (fields === 'id' && /^(fb_page_|ig_biz_)/.test(id)) {
        // reconcile canary: can this token still read the account itself?
        if (state.canary === 'fail') return graphError(res, 400, 100, 33, `Unsupported get request. Object with ID '${id}' does not exist, cannot be loaded due to missing permissions, or does not support this operation.`);
        return send(res, 200, { id }, usageHeader);
      }
      if (fields === 'id') {
        // single comment existence check
        if (state.commentLookup === 'missing_perm' || state.commentLookup === 'gone') {
          return graphError(res, 400, 100, 33,
            `Unsupported get request. Object with ID '${id}' does not exist, cannot be loaded due to missing permissions, or does not support this operation.`);
        }
        return send(res, 200, { id }, usageHeader);
      }
      if (fields === 'effective_object_story_id') {
        return send(res, 200, { id, effective_object_story_id: `${id}_story` }, usageHeader);
      }
      if (state.postLookup === 'dark' && !id.endsWith('_story')) {
        return graphError(res, 400, 100, 33, `Unsupported get request. Object with ID '${id}' does not exist.`);
      }
      return send(res, 200, { id, message: `Mock Graph caption for ${id}`, caption: `Mock Graph caption for ${id}`, created_time: new Date().toISOString(),
        timestamp: new Date().toISOString(), permalink_url: `https://facebook.com/${id}`, permalink: `https://instagram.com/p/${id}`, status_type: 'added_photos', media_type: 'IMAGE', promotion_status: 'inactive' }, usageHeader);
    }

    send(res, 404, { error: 'mock: unknown path' });
  });
});

server.listen(PORT, '127.0.0.1', () => console.log(`[mock] listening on ${PORT}`));

// HTTPS listener (Cloudflare Access JWKS must be fetched over https)
const https = require('https');
https.createServer({ key: fs.readFileSync(path.join(WORK, 'tls-key.pem')), cert: fs.readFileSync(path.join(WORK, 'tls-cert.pem')) }, (req, res) => server.emit('request', req, res))
  .listen(PORT + 1, '127.0.0.1', () => console.log(`[mock] https on ${PORT + 1}`));
