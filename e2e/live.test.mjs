// Live-mode end-to-end suite: real Cloudflare Access JWT verification, with Meta Graph,
// OpenAI and the Access JWKS served by e2e/mock-server.cjs. Run through e2e/run.sh.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { SignJWT, importPKCS8 } from 'jose';
import { sql, WORK } from './lib.mjs';

const BASE = process.argv[2] || 'http://localhost:3107';
const MOCK = 'http://127.0.0.1:4599';
const ISS = 'https://localhost:4600';
const AUD = 'audit-aud';
const H = WORK;
const key = await importPKCS8(fs.readFileSync(`${H}/jwt-private.pem`, 'utf8'), 'RS256');
let failures = 0, total = 0;
const check = (name, ok, detail = '') => { total++; if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const control = (s) => fetch(`${MOCK}/__control`, { method: 'POST', body: JSON.stringify(s) });
const mockLog = () => fs.readFileSync(`${H}/requests.jsonl`, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));

async function jwt(email, { aud = AUD, iss = ISS, exp = '1h', k = key } = {}) {
  return new SignJWT({ email, type: 'app' }).setProtectedHeader({ alg: 'RS256', kid: 'audit-kid' })
    .setIssuer(iss).setAudience(aud).setIssuedAt().setExpirationTime(exp).sign(k);
}
async function req(path, { token, cookie, method = 'GET', body, extraHeaders = {} } = {}) {
  const headers = { 'content-type': 'application/json', ...extraHeaders };
  if (token) headers['cf-access-jwt-assertion'] = token;
  if (cookie) headers.cookie = `CF_Authorization=${cookie}`;
  const r = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {}
  return { status: r.status, text, json, location: r.headers.get('location') };
}

// memberships for role tests
sql(`insert into "Membership"(id,"workspaceId",email,role) select gen_random_uuid(), id, 'viewer@audit.test', 'VIEWER' from "Workspace" where slug='default' on conflict do nothing`);

const admin = await jwt('dev@localhost');
const viewer = await jwt('viewer@audit.test');
const stranger = await jwt('stranger@audit.test');

// ---------------------------------------------------------------- Cloudflare Access auth
check('no token → API 401', (await req('/api/health')).status === 401);
{ const r = await req('/inbox'); check('no token → page redirect to /auth/denied', r.status === 307 && (r.location || '').includes('/auth/denied'), r.location); }
{
  const h = await req('/api/health', { token: admin });
  check('valid JWT (header) → 200', h.status === 200);
  check('simulator not offered in production without ENABLE_SIMULATOR', h.json?.simulatorEnabled === false, `simulatorEnabled=${h.json?.simulatorEnabled}`);
}
check('valid JWT (cookie) → 200', (await req('/api/health', { cookie: admin })).status === 200);
check('expired JWT → 401', (await req('/api/health', { token: await jwt('dev@localhost', { exp: Math.floor(Date.now() / 1000) - 60 }) })).status === 401);
check('wrong audience → 401', (await req('/api/health', { token: await jwt('dev@localhost', { aud: 'other-app' }) })).status === 401);
{
  // Same kid, but HMAC-signed with a guessable secret: must not be accepted whatever the key type.
  const hs = await new SignJWT({ email: 'dev@localhost', type: 'app' }).setProtectedHeader({ alg: 'HS256', kid: 'audit-kid' })
    .setIssuer(ISS).setAudience(AUD).setIssuedAt().setExpirationTime('1h').sign(new TextEncoder().encode('audit-aud'));
  check('HS256-signed token → 401 (only RS256 accepted)', (await req('/api/health', { token: hs })).status === 401);
}
{
  // The browser attaches CF_Authorization to a cross-site POST when SameSite=None (Access's default).
  const body = { brandName: 'Pwned', toneGuidelines: 'x', prohibitedPhrases: '', escalationRules: '', bookingUrl: 'https://evil.example/book' };
  const xs = await req('/api/settings', { cookie: admin, method: 'POST', body, extraHeaders: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' } });
  check('cross-site POST carrying the Access cookie → 403', xs.status === 403, `status=${xs.status}`);
  const name = sql(`select string_agg("brandName", ',') from "BrandVoiceConfig"`);
  check('settings untouched by the cross-site POST', name !== 'Pwned', `brandName=${name}`);
}
check('wrong issuer → 401', (await req('/api/health', { token: await jwt('dev@localhost', { iss: 'https://evil.cloudflareaccess.com' }) })).status === 401);
{
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const forged = await new SignJWT({ email: 'dev@localhost' }).setProtectedHeader({ alg: 'RS256', kid: 'audit-kid' }).setIssuer(ISS).setAudience(AUD).setExpirationTime('1h').sign(privateKey);
  check('JWT signed by foreign key → 401', (await req('/api/health', { token: forged })).status === 401);
  const none = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url') + '.' + Buffer.from(JSON.stringify({ email: 'dev@localhost', iss: ISS, aud: AUD, exp: 9999999999 })).toString('base64url') + '.';
  check('alg=none JWT → 401', (await req('/api/health', { token: none })).status === 401);
}
check('VIEWER can read', (await req('/api/comments', { token: viewer })).status === 200);
{
  const id = sql(`select id from "Comment" where "isFromBrand"=false limit 1`);
  check('VIEWER cannot reply (403)', (await req(`/api/comments/${id}/reply`, { token: viewer, method: 'POST', body: { message: 'x' } })).status === 403);
  check('VIEWER cannot change settings (403)', (await req('/api/settings', { token: viewer, method: 'POST', body: { brandName: 'x', toneGuidelines: '', prohibitedPhrases: '', escalationRules: '' } })).status === 403);
}
check('authenticated non-member → 403 on API', (await req('/api/health', { token: stranger })).status === 403);
{
  const r = await req('/inbox', { token: stranger });
  check('non-member sees the no-access page, not an empty inbox', r.status === 200 && r.text.includes('have access yet') && r.text.includes('stranger@audit.test') && !r.text.includes('Needs attention'), `status=${r.status}`);
}

// ---------------------------------------------------------------- Meta Graph (live mode via mock)
fs.writeFileSync(`${H}/requests.jsonl`, '');
await control({ commentLookup: 'exists', postLookup: 'ok', openai: 'ok', graphUsage: 0 });
{
  const s = await req('/api/settings', { token: admin });
  check('settings token check hits Graph /me (live)', s.json?.tokenStatus?.valid === true, JSON.stringify(s.json?.tokenStatus));
  const me = mockLog().find((e) => e.path.endsWith('/me'));
  check('Graph call carries Bearer token', me?.hasAuth && me.authPrefix.startsWith('Bearer EAAB'), me?.authPrefix);
  check('Graph call sends appsecret_proof', (me?.query || '').includes('appsecret_proof'), `query=${me?.query}`);
}
{
  const id = sql(`select c.id from "Comment" c join "Post" p on p.id=c."postId" join "PlatformAccount" a on a.id=p."accountId" where c."isFromBrand"=false and a.platform='INSTAGRAM' limit 1`);
  fs.writeFileSync(`${H}/requests.jsonl`, '');
  const r = await req(`/api/comments/${id}/reply`, { token: admin, method: 'POST', body: { message: 'Live-mode dry-run reply' } });
  const call = mockLog().find((e) => e.method === 'POST');
  check('IG reply → POST /{comment}/replies', r.status === 200 && /\/replies$/.test(call?.path || ''), `${call?.method} ${call?.path} body=${JSON.stringify(call?.body)}`);
  // Meta answers 500 after a publish: the reply may be live, so it must not be sent again.
  await control({ replyStatus: 500 });
  fs.writeFileSync(`${H}/requests.jsonl`, '');
  const unsure = await req(`/api/comments/${id}/reply`, { token: admin, method: 'POST', body: { message: 'Reply during a Meta outage' } });
  const publishes = mockLog().filter((e) => e.method === 'POST' && /\/replies$/.test(e.path || '')).length;
  await control({ replyStatus: 200 });
  check('Meta 5xx on publish → 504 "check before resending", sent once (no blind retry)', unsure.status === 504 && unsure.json?.code === 'reply_unconfirmed' && publishes === 1, `status=${unsure.status} code=${unsure.json?.code} publishes=${publishes}`);
  const fbId = sql(`select c.id from "Comment" c join "Post" p on p.id=c."postId" join "PlatformAccount" a on a.id=p."accountId" where c."isFromBrand"=false and a.platform='FACEBOOK' limit 1`);
  fs.writeFileSync(`${H}/requests.jsonl`, '');
  await req(`/api/comments/${fbId}/visibility`, { token: admin, method: 'POST', body: { isHidden: true } });
  const hide = mockLog().find((e) => e.method === 'POST');
  check('FB hide → POST /{comment} {is_hidden:true}', hide?.body?.is_hidden === true, `${hide?.path} ${JSON.stringify(hide?.body)}`);
}
{
  // dark post resolution on first sight of a post
  await control({ postLookup: 'dark' });
  fs.writeFileSync(`${H}/requests.jsonl`, '');
  const ext = `live_dark_${Date.now()}`;
  const raw = JSON.stringify({ object: 'page', entry: [{ id: 'fb_page_1092837465', time: 1, changes: [{ field: 'feed', value: { item: 'comment', verb: 'add', comment_id: ext, post_id: `adpost_${Date.now()}`, message: 'Is this available in the UK?', from: { id: 'c9', name: 'Dee' } } }] }] });
  const sig = 'sha256=' + crypto.createHmac('sha256', 'audit_app_secret_123').update(raw).digest('hex');
  await fetch(`${BASE}/api/webhooks/meta`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig }, body: raw });
  await sleep(3000);
  const row = sql(`select p."isPaidAd", p."effectiveStoryId" from "Comment" c join "Post" p on p.id=c."postId" where c."externalCommentId"='${ext}'`);
  check('dark post resolved via effective_object_story_id', row.startsWith('t|'), `isPaidAd|effectiveStoryId = ${row}`);
  await control({ postLookup: 'ok' });
}

// ---------------------------------------------------------------- OpenAI (live mode via mock)
{
  const calls = mockLog().filter((e) => e.path === '/v1/responses');
  const triageCall = calls.find((e) => e.body?.text?.format?.type === 'json_schema');
  check('triage uses OpenAI Responses API with strict JSON schema', Boolean(triageCall), `model=${triageCall?.body?.model} strict=${triageCall?.body?.text?.format?.strict}`);
  fs.writeFileSync(`${H}/openai-triage-request.json`, JSON.stringify(triageCall?.body ?? null, null, 2));
  const emb = mockLog().find((e) => e.path === '/v1/embeddings');
  check('embedding call made for high-intent comment', Boolean(emb), `model=${emb?.body?.model} dims=${emb?.body?.dimensions}`);
}
{
  fs.writeFileSync(`${H}/requests.jsonl`, '');
  const gen = await req('/api/insights/generate', { token: admin, method: 'POST' });
  const briefCall = mockLog().find((e) => e.path === '/v1/responses');
  fs.writeFileSync(`${H}/openai-briefs-request.json`, JSON.stringify(briefCall?.body ?? null, null, 2));
  check('insights generation calls OpenAI (gpt-4o, strict schema)', gen.status === 200 && Boolean(briefCall), `model=${briefCall?.body?.model} clusters=${gen.json?.count}`);
  const schemaText = JSON.stringify(briefCall?.body?.text?.format?.schema || {});
  const unsupported = ['minLength', 'maxLength'].filter((k) => schemaText.includes(`"${k}"`));
  check('brief schema avoids keywords OpenAI strict mode rejects', unsupported.length === 0, unsupported.length ? `schema contains ${unsupported.join(', ')}` : '');
}
{
  // OpenAI outage: embeddings fall back to hash vectors which are then persisted alongside real ones
  await control({ openai: '500' });
  const ext = `live_oai_down_${Date.now()}`;
  const raw = JSON.stringify({ object: 'page', entry: [{ id: 'fb_page_1092837465', time: 1, changes: [{ field: 'feed', value: { item: 'comment', verb: 'add', comment_id: ext, post_id: 'fb_post_77201', message: 'What does the enterprise pricing look like?', from: { id: 'c10', name: 'Eve' } } }] }] });
  const sig = 'sha256=' + crypto.createHmac('sha256', 'audit_app_secret_123').update(raw).digest('hex');
  await fetch(`${BASE}/api/webhooks/meta`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig }, body: raw });
  await sleep(6000);
  const row = sql(`select t.category, t."aiReasoning", c.embedding is not null from "Comment" c join "CommentTriage" t on t."commentId"=c.id where c."externalCommentId"='${ext}'`);
  check('OpenAI outage → deterministic triage fallback (comment not dropped)', row.includes('LEAD_ENQUIRY'), row);
  check('OpenAI outage does not persist non-semantic fallback embedding', row.endsWith('|f'), `embedding stored=${row.split('|').pop()} (hash vector mixed into semantic space)`);
  await control({ openai: 'ok' });
}

// ---------------------------------------------------------------- Graph rate-limit cooldown
{
  await control({ graphUsage: 95 });
  await req('/api/settings', { token: admin }); // arms cooldown from x-app-usage
  const id = sql(`select id from "Comment" where "isFromBrand"=false limit 1`);
  const r = await req(`/api/comments/${id}/visibility`, { token: admin, method: 'POST', body: { isHidden: false } });
  check('Graph cooldown → 503 + Retry-After with a clear message (M-5)', r.status === 503 && r.json?.code === 'META_RATE_LIMITED', `status=${r.status} body=${r.text.slice(0, 100)}`);
  await control({ graphUsage: 0 });
}

// ---------------------------------------------------------------- reconcile safety (B-2)
const cron = async () => (await fetch(`${BASE}/api/cron/reconcile`, { headers: { authorization: 'Bearer audit_cron_secret_abcdef' } })).json();
const recentCount = () => Number(sql(`select count(*) from "Comment" where "isFromBrand"=false and "publishedAt" > now() - interval '30 days'`));
{
  await sleep(61000); // let the cooldown armed above expire
  fs.writeFileSync(`${H}/requests.jsonl`, '');
  // 1. token lost a permission: every comment lookup answers 100/33, account itself still readable
  await control({ commentLookup: 'missing_perm', canary: 'ok', missingIds: [] });
  const before = recentCount();
  const j = await cron();
  const marked = Number(sql(`select count(*) from "Comment" where "missingSinceAt" is not null`));
  check('permission loss: circuit breaker trips, nothing deleted or marked', j.deleted === 0 && marked === 0 && recentCount() === before && (j.accounts || []).some((a) => /breaker|missing/i.test(a.skippedReason || '')), `before=${before} deleted=${j.deleted} marked=${marked} reasons=${(j.accounts || []).map((a) => a.skippedReason).join(',')}`);
  const log = mockLog();
  const batchCall = log.find((e) => e.path === '/' && e.method === 'POST');
  check('reconcile uses the Graph Batch API (≤50 per call)', Boolean(batchCall) && JSON.parse(batchCall.body.batch).length <= 50, `batch calls=${log.filter((e) => e.path === '/').length}`);
  check('batch call carries appsecret_proof and Bearer token', (batchCall?.query || '').includes('appsecret_proof') && batchCall?.hasAuth, batchCall?.query);
  const noProof = log.filter((e) => e.host === 'graph.facebook.com' && !(e.query || '').includes('appsecret_proof'));
  check('every Graph call in this run sends appsecret_proof', noProof.length === 0, `without proof: ${noProof.length}`);

  // 2. token cannot even read the account: skipped by the canary
  await control({ commentLookup: 'missing_perm', canary: 'fail' });
  const j2 = await cron();
  check('canary failure: account skipped, nothing deleted', j2.deleted === 0 && (j2.accounts || []).every((a) => a.checked === 0 || a.skippedReason), JSON.stringify((j2.accounts || []).map((a) => ({ p: a.platform, s: a.skippedReason }))));

  // 3. invalid token: unknown, never deletes
  await control({ commentLookup: 'invalid_token', canary: 'ok' });
  const j3 = await cron();
  check('expired token: no deletions', j3.deleted === 0 && recentCount() === before, `deleted=${j3.deleted}`);

  // 4. one comment genuinely deleted: marked on first sighting, deleted after grace (grace=0 in this env)
  const victim = sql(`select c."externalCommentId" from "Comment" c join "Post" p on p.id=c."postId" join "PlatformAccount" a on a.id=p."accountId" where c."isFromBrand"=false and a.platform='INSTAGRAM' and c."publishedAt" > now() - interval '30 days' order by c."publishedAt" desc limit 1`);
  const survivor = sql(`select c."externalCommentId" from "Comment" c join "Post" p on p.id=c."postId" join "PlatformAccount" a on a.id=p."accountId" where c."isFromBrand"=false and a.platform='FACEBOOK' and c."publishedAt" > now() - interval '30 days' order by c."publishedAt" desc limit 1`);
  await control({ commentLookup: 'exists', canary: 'ok', missingIds: [victim, survivor] });
  const j4 = await cron();
  const m4 = sql(`select "externalCommentId" from "Comment" where "missingSinceAt" is not null order by 1`);
  check('first sighting only marks missingSinceAt (no delete)', j4.deleted === 0 && j4.marked === 2 && m4.split('\n').length === 2, `marked=${j4.marked} deleted=${j4.deleted} rows=${m4.replace(/\n/g, ',')}`);
  // the FB one comes back (transient), the IG one stays gone
  await control({ missingIds: [victim] });
  const j5 = await cron();
  const victimLeft = sql(`select count(*) from "Comment" where "externalCommentId"='${victim}'`);
  const survivorRow = sql(`select "missingSinceAt" is null from "Comment" where "externalCommentId"='${survivor}'`);
  check('still missing after grace → hard-deleted', j5.deleted === 1 && victimLeft === '0', `deleted=${j5.deleted} victim rows=${victimLeft}`);
  check('reappeared comment is restored (marker cleared)', j5.restored === 1 && survivorRow === 't', `restored=${j5.restored} cleared=${survivorRow}`);
  await control({ missingIds: [] });
}

console.log(`\n${total - failures}/${total} checks passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
