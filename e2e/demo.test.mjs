// Demo-mode end-to-end suite: AUTH_PROVIDER=none, no Meta/OpenAI keys, production build.
// Run through e2e/run.sh, or: node e2e/demo.test.mjs [baseUrl] with the env from run.sh.
import crypto from 'node:crypto';
import { sql } from './lib.mjs';

const BASE = process.argv[2] || 'http://localhost:3105';
const APP_SECRET = process.env.META_APP_SECRET || 'audit_app_secret_123';
const VERIFY = process.env.META_WEBHOOK_VERIFY_TOKEN || 'audit_verify_token';
const CRON = process.env.CRON_SECRET || 'audit_cron_secret_abcdef';
const results = [];
let failures = 0;

function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
}


async function req(path, opts = {}) {
  const res = await fetch(BASE + path, { redirect: 'manual', ...opts });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, headers: res.headers, text, json };
}
const post = (path, body, headers = {}) =>
  req(path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });

function sign(raw) {
  return 'sha256=' + crypto.createHmac('sha256', APP_SECRET).update(raw).digest('hex');
}
async function webhook(payload, { signature } = {}) {
  const raw = JSON.stringify(payload);
  return req('/api/webhooks/meta', { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature ?? sign(raw) }, body: raw });
}
const fbFeed = (pageId, value) => ({ object: 'page', entry: [{ id: pageId, time: Math.floor(Date.now() / 1000), changes: [{ field: 'feed', value }] }] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms = 6000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = fn(); if (v) return v; await sleep(250); }
  return fn();
}

// ---------------------------------------------------------------- pages & headers
for (const p of ['/', '/inbox', '/analytics', '/insights', '/settings', '/auth/denied']) {
  const r = await req(p);
  check(`page ${p}`, r.status === 200 || (p === '/' && [307, 308].includes(r.status)), `status ${r.status}`);
}
{
  const r = await req('/inbox');
  const h = (k) => r.headers.get(k);
  const csp = h('content-security-policy') || '';
  check('security headers present', Boolean(csp && h('x-frame-options') === 'DENY' && h('x-content-type-options') === 'nosniff'), csp);
  const scriptSrc = (csp.split(';').find((d) => d.trim().startsWith('script-src')) || '').trim();
  const nonce = (scriptSrc.match(/'nonce-([^']+)'/) || [])[1];
  check('page CSP uses a per-request nonce, no unsafe-inline scripts', Boolean(nonce) && !scriptSrc.includes("'unsafe-inline'") && scriptSrc.includes("'strict-dynamic'"), scriptSrc);
  check('inline theme script carries the nonce', Boolean(nonce) && r.text.includes(`nonce="${nonce}"`));
  const r2 = await req('/inbox');
  check('nonce changes on every request', !r2.headers.get('content-security-policy')?.includes(`'nonce-${nonce}'`));
  const api = await req('/api/healthz');
  check("API responses get CSP default-src 'none'", (api.headers.get('content-security-policy') || '').startsWith("default-src 'none'"), api.headers.get('content-security-policy'));
  check('no x-powered-by header', !h('x-powered-by'), `x-powered-by=${h('x-powered-by')}`);
  check('HSTS header', Boolean(h('strict-transport-security')), 'missing Strict-Transport-Security');
}

// ---------------------------------------------------------------- liveness
{
  const r = await req('/api/healthz');
  check('GET /api/healthz → 200 {status:ok}', r.status === 200 && r.json?.status === 'ok' && !('webhookStatus' in (r.json || {})), r.text);
}

// ---------------------------------------------------------------- read APIs
const health = await req('/api/health');
check('GET /api/health', health.status === 200 && health.json?.success, health.text.slice(0, 120));
check('simulator offered when ENABLE_SIMULATOR=true (admin)', health.json?.simulatorEnabled === true, `simulatorEnabled=${health.json?.simulatorEnabled}`);
const analytics = await req('/api/analytics');
check('GET /api/analytics', analytics.status === 200 && typeof analytics.json?.stats?.totalComments === 'number', `total=${analytics.json?.stats?.totalComments}`);
for (const q of ['NEEDS_ATTENTION', 'HIGH_INTENT', 'COMPLAINTS', 'ANSWERED', 'SPAM']) {
  const r = await req(`/api/comments?queue=${q}`);
  check(`GET /api/comments queue=${q}`, r.status === 200 && Array.isArray(r.json?.comments), `count=${r.json?.count}`);
}
{
  const r = await req('/api/comments?queue=ALL&limit=1000');
  check('limit capped at 100', r.status === 200 && r.json.count <= 100, `count=${r.json?.count}`);
  check('no accessToken in /api/comments', !r.text.includes('accessToken'));
  const bad = await req('/api/comments?platform=TWITTER');
  check('invalid platform → 400', bad.status === 400);
}
{
  const r = await req('/api/settings');
  check('GET /api/settings', r.status === 200 && r.json?.brandVoice, `role=${r.json?.workspace?.role} token=${JSON.stringify(r.json?.tokenStatus)}`);
  check('no accessToken in /api/settings', !r.text.includes('accessToken'));
  check('settings shows no fabricated META_APP_ID (M-8)', r.json?.metaConfig?.appId !== '1029384756', `appId=${r.json?.metaConfig?.appId}`);
  check('settings reports Graph API v26.0', r.json?.metaConfig?.apiVersion === 'v26.0', r.json?.metaConfig?.apiVersion);
}
const insights = await req('/api/insights');
check('GET /api/insights', insights.status === 200 && Array.isArray(insights.json?.clusters), `clusters=${insights.json?.clusters?.length}`);

// ---------------------------------------------------------------- identity header spoofing
{
  const r = await req('/api/settings', { headers: { 'x-user-email': 'attacker@evil.test', 'x-user-provider': 'dev', 'x-user-sig': 'deadbeef' } });
  check('spoofed x-user-* headers ignored (identity from provider)', r.status === 200);
  const pub = await req('/api/cron/reconcile', { headers: { 'x-user-email': 'attacker@evil.test', 'x-user-provider': 'none', 'x-user-sig': 'x' } });
  check('public path still requires CRON_SECRET with spoofed headers', pub.status === 401);
}

// ---------------------------------------------------------------- cross-site request forgery
{
  // What a hostile page can send with the Access cookie: fetch(..., { mode: 'no-cors', credentials: 'include' }).
  const before = (await req('/api/settings')).json?.brandVoice?.bookingUrl ?? null;
  const evil = JSON.stringify({ brandName: 'Acme Analytics', toneGuidelines: 'x', prohibitedPhrases: '', escalationRules: '', bookingUrl: 'https://evil.example/book' });
  const xs = await req('/api/settings', { method: 'POST', headers: { 'content-type': 'text/plain;charset=UTF-8', origin: 'https://evil.example', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors' }, body: evil });
  check('cross-site POST is refused (403)', xs.status === 403, `status=${xs.status}`);
  const xsJson = await post('/api/settings', evil, { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' });
  check('cross-site POST with a JSON body is refused too', xsJson.status === 403, `status=${xsJson.status}`);
  const oldBrowser = await post('/api/settings', evil, { origin: 'https://evil.example' });
  check('foreign Origin without Sec-Fetch-Site is refused', oldBrowser.status === 403, `status=${oldBrowser.status}`);
  const sibling = await post('/api/comments/bulk', { ids: ['x'], action: 'archive' }, { 'sec-fetch-site': 'same-site' });
  check('same-site (sibling subdomain) POST is refused', sibling.status === 403, `status=${sibling.status}`);
  const plain = await req('/api/settings', { method: 'POST', headers: { 'content-type': 'text/plain', 'sec-fetch-site': 'same-origin' }, body: evil });
  check('non-JSON body is refused (415)', plain.status === 415, `status=${plain.status}`);
  const after = (await req('/api/settings')).json?.brandVoice?.bookingUrl ?? null;
  check('settings unchanged after the blocked attempts', after === before, `before=${before} after=${after}`);
  const sameOrigin = await req('/api/settings', { headers: { 'sec-fetch-site': 'cross-site' } });
  check('cross-site GET still works (reads are not guarded)', sameOrigin.status === 200);
  const hook = await req('/api/webhooks/meta', { method: 'POST', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site', 'x-hub-signature-256': 'sha256=00' }, body: '{}' });
  check('public webhook keeps its own check (401, not 403)', hook.status === 401, `status=${hook.status}`);
}

// ---------------------------------------------------------------- webhook handshake
{
  const ok = await req(`/api/webhooks/meta?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=12345`);
  check('webhook handshake valid token echoes challenge', ok.status === 200 && ok.text === '12345');
  const bad = await req('/api/webhooks/meta?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1');
  check('webhook handshake wrong token → 403', bad.status === 403);
  const ct = ok.headers.get('content-type');
  check('handshake echoes as text/plain', (ct || '').startsWith('text/plain'), ct);
}

// ---------------------------------------------------------------- webhook signatures
const FB_PAGE = 'fb_page_1092837465';
const IG_BIZ = 'ig_biz_9928374102';
{
  const p = fbFeed(FB_PAGE, { item: 'comment', verb: 'add', comment_id: 'x_1', post_id: 'fb_post_x', message: 'hi', from: { id: 'u1', name: 'U' } });
  const raw = JSON.stringify(p);
  const none = await req('/api/webhooks/meta', { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw });
  check('webhook without signature → 401', none.status === 401);
  const bad = await webhook(p, { signature: 'sha256=' + '0'.repeat(64) });
  check('webhook with bad signature → 401', bad.status === 401);
  const junk = await webhook(p, { signature: 'sha256=zz' });
  check('webhook with malformed signature → 401', junk.status === 401);
}

// ---------------------------------------------------------------- webhook ingest (direct-exec fallback)
const stamp = Date.now();
const cid = `audit_fb_${stamp}`;
{
  const r = await webhook(fbFeed(FB_PAGE, {
    item: 'comment', verb: 'add', comment_id: cid, post_id: 'fb_post_77201', parent_id: 'fb_post_77201',
    message: 'Does this integrate with HubSpot? We need it for our team', created_time: Math.floor(Date.now() / 1000), from: { id: 'cust_1', name: 'Casey Customer' },
  }));
  check('signed FB comment webhook → 200', r.status === 200 && r.json?.queuedEvents === 1, `dispatch=${r.json?.dispatch}`);
  const row = await waitFor(() => sql(`select t.status, t.category from "Comment" c join "CommentTriage" t on t."commentId"=c.id where c."externalCommentId"='${cid}'`));
  check('FB comment ingested + triaged', Boolean(row), row);
}
{
  const unknown = `audit_unknown_${stamp}`;
  await webhook(fbFeed('999999', { item: 'comment', verb: 'add', comment_id: unknown, post_id: 'p', message: 'hello', from: { id: 'u', name: 'U' } }));
  await sleep(1500);
  check('unknown Page id is ignored (no phantom account)', sql(`select count(*) from "Comment" where "externalCommentId"='${unknown}'`) === '0');
}
{
  // IG comment
  const igc = `audit_ig_${stamp}`;
  await webhook({ object: 'instagram', entry: [{ id: IG_BIZ, time: 1, changes: [{ field: 'comments', value: { id: igc, text: 'What is the price for 10 seats?', from: { id: 'ig_u', username: 'ig_user' }, media: { id: 'ig_post_88301' } } }] }] });
  const row = await waitFor(() => sql(`select t.category from "Comment" c join "CommentTriage" t on t."commentId"=c.id where c."externalCommentId"='${igc}'`));
  check('IG comment ingested + triaged', Boolean(row), row);
}

// ---------------------------------------------------------------- idempotency / human-state preservation
{
  const id = sql(`select id from "Comment" where "externalCommentId"='${cid}'`);
  const t = await post(`/api/comments/${id}/triage`, { status: 'ANSWERED', priority: 'P4_LOW' });
  check('manual triage override → 200', t.status === 200 && t.json?.overridesLogged >= 1, `overrides=${t.json?.overridesLogged}`);
  // Meta redelivers the same event (at-least-once delivery)
  await webhook(fbFeed(FB_PAGE, { item: 'comment', verb: 'add', comment_id: cid, post_id: 'fb_post_77201', parent_id: 'fb_post_77201', message: 'Does this integrate with HubSpot? We need it for our team', from: { id: 'cust_1', name: 'Casey Customer' } }));
  await sleep(2000);
  const after = sql(`select t.status, t.priority from "CommentTriage" t join "Comment" c on c.id=t."commentId" where c."externalCommentId"='${cid}'`);
  check('duplicate webhook delivery preserves human triage (status/priority)', after === 'ANSWERED|P4_LOW', `after redelivery: ${after}`);
  // edited
  await webhook(fbFeed(FB_PAGE, { item: 'comment', verb: 'edited', comment_id: cid, post_id: 'fb_post_77201', parent_id: 'fb_post_77201', message: 'edited text: this is broken and I want a refund', from: { id: 'cust_1', name: 'Casey Customer' } }));
  await sleep(2000);
  const ed = sql(`select c.body, t.status, t.priority, t."aiCategory" from "CommentTriage" t join "Comment" c on c.id=t."commentId" where c."externalCommentId"='${cid}'`);
  check('edited comment updates body + AI fields but keeps human status/priority (H-1)', ed.startsWith('edited text') && ed.includes('|ANSWERED|P4_LOW|'), ed);
  // hide event without message
  await webhook(fbFeed(FB_PAGE, { item: 'comment', verb: 'hide', comment_id: cid, post_id: 'fb_post_77201', parent_id: 'fb_post_77201', from: { id: 'cust_1', name: 'Casey Customer' } }));
  await sleep(2000);
  const body = sql(`select body, "isHidden" from "Comment" where "externalCommentId"='${cid}'`);
  check('hide event without message keeps body', !body.startsWith('|') && body.endsWith('|t'), `body|isHidden = "${body}"`);
  await webhook(fbFeed(FB_PAGE, { item: 'comment', verb: 'unhide', comment_id: cid, post_id: 'fb_post_77201', parent_id: 'fb_post_77201', from: { id: 'cust_1', name: 'Casey Customer' } }));
  await sleep(1500);
  check('unhide event clears isHidden (H-2)', sql(`select "isHidden" from "Comment" where "externalCommentId"='${cid}'`) === 'f');
}

// ---------------------------------------------------------------- follow-up visibility
{
  const parentExt = `audit_parent_${stamp}`;
  const followExt = `audit_follow_${stamp}`;
  await webhook(fbFeed(FB_PAGE, { item: 'comment', verb: 'add', comment_id: parentExt, post_id: 'fb_post_77201', parent_id: 'fb_post_77201', message: 'Is there an API?', from: { id: 'cust_2', name: 'Pat' } }));
  await waitFor(() => sql(`select id from "Comment" where "externalCommentId"='${parentExt}'`));
  const pid = sql(`select id from "Comment" where "externalCommentId"='${parentExt}'`);
  await post(`/api/comments/${pid}/reply`, { message: 'Yes, see our docs.' });
  await webhook(fbFeed(FB_PAGE, { item: 'comment', verb: 'add', comment_id: followExt, post_id: 'fb_post_77201', parent_id: parentExt, message: 'Thanks, but the docs link is broken, can you help urgently?', from: { id: 'cust_2', name: 'Pat' } }));
  const st = await waitFor(() => sql(`select t.status from "Comment" c join "CommentTriage" t on t."commentId"=c.id where c."externalCommentId"='${followExt}'`));
  const inbox = await req('/api/comments?queue=NEEDS_ATTENTION&limit=100');
  const surfaced = inbox.json.comments.some((c) => c.id === pid || c.externalCommentId === followExt);
  check('customer follow-up after brand reply surfaces in NEEDS_ATTENTION', surfaced, `follow-up triage status=${st}; parent status=${sql(`select status from "CommentTriage" where "commentId"='${pid}'`)}`);
}

// ---------------------------------------------------------------- reply / native sync race
{
  const ext = `audit_reply_${stamp}`;
  await webhook(fbFeed(FB_PAGE, { item: 'comment', verb: 'add', comment_id: ext, post_id: 'fb_post_77201', parent_id: 'fb_post_77201', message: 'how much is it?', from: { id: 'cust_3', name: 'Rob' } }));
  await waitFor(() => sql(`select id from "Comment" where "externalCommentId"='${ext}'`));
  const id = sql(`select id from "Comment" where "externalCommentId"='${ext}'`);
  const empty = await post(`/api/comments/${id}/reply`, { message: '   ' });
  check('empty reply → 400', empty.status === 400);
  const long = await post(`/api/comments/${id}/reply`, { message: 'x'.repeat(2201) });
  check('reply >2200 chars → 400', long.status === 400);
  const r = await post(`/api/comments/${id}/reply`, { message: 'Thanks Rob, pricing sent by DM.' });
  check('reply (mock Graph) → 200 + ANSWERED', r.status === 200 && r.json?.triage?.status === 'ANSWERED', `respondedBy=${r.json?.triage?.respondedBy}`);
  const replyExt = r.json?.reply?.externalCommentId;
  const dup = await post(`/api/comments/${id}/reply`, { message: 'Thanks Rob, pricing sent by DM.' });
  check('double-submitted reply is not sent twice (M-6)', dup.status === 200 && dup.json?.duplicate === true && dup.json?.reply?.externalCommentId === replyExt, JSON.stringify({ duplicate: dup.json?.duplicate }));
  // Two sends at the same moment (double click, two tabs, two teammates): one posts, the other is held off.
  const ext2 = `audit_reply_race_${stamp}`;
  await webhook(fbFeed(FB_PAGE, { item: 'comment', verb: 'add', comment_id: ext2, post_id: 'fb_post_77201', parent_id: 'fb_post_77201', message: 'do you ship to Ireland?', from: { id: 'cust_9', name: 'Aoife' } }));
  await waitFor(() => sql(`select id from "Comment" where "externalCommentId"='${ext2}'`));
  const id2 = sql(`select id from "Comment" where "externalCommentId"='${ext2}'`);
  const racers = await Promise.all([1, 2, 3].map(() => post(`/api/comments/${id2}/reply`, { message: 'Yes, we ship to Ireland.' })));
  const fresh = racers.filter((x) => x.status === 200 && !x.json?.duplicate).length;
  const heldOff = racers.filter((x) => x.status === 409 || (x.status === 200 && x.json?.duplicate === true)).length;
  check('concurrent sends publish exactly once', fresh === 1 && heldOff === 2, racers.map((x) => `${x.status}${x.json?.duplicate ? ' dup' : ''}${x.json?.code ? ' ' + x.json.code : ''}`).join(', '));
  check('send claim is released afterwards', sql(`select count(*) from "SendLock" where key='comment-reply:${id2}'`) === '0');
  // Meta echoes our own reply back through the webhook
  await webhook(fbFeed(FB_PAGE, { item: 'comment', verb: 'add', comment_id: replyExt, post_id: 'fb_post_77201', parent_id: ext, message: 'Thanks Rob, pricing sent by DM.', from: { id: FB_PAGE, name: 'Acme Analytics UK' } }));
  await sleep(1500);
  const rb = sql(`select "respondedBy" from "CommentTriage" where "commentId"='${id}'`);
  check('webhook echo of in-app reply keeps respondedBy attribution', rb !== 'Native App (Meta)', `respondedBy now "${rb}"`);
}

// ---------------------------------------------------------------- GDPR remove
{
  const ext = `audit_gdpr_${stamp}`;
  await webhook(fbFeed(FB_PAGE, { item: 'comment', verb: 'add', comment_id: ext, post_id: 'fb_post_77201', parent_id: 'fb_post_77201', message: 'delete me later', from: { id: 'cust_4', name: 'G' } }));
  await waitFor(() => sql(`select id from "Comment" where "externalCommentId"='${ext}'`));
  await webhook(fbFeed('fb_other_page', { item: 'comment', verb: 'remove', comment_id: ext, post_id: 'fb_post_77201' }));
  await sleep(1200);
  check('remove from a different Page is refused', sql(`select count(*) from "Comment" where "externalCommentId"='${ext}'`) === '1');
  await webhook(fbFeed(FB_PAGE, { item: 'comment', verb: 'remove', comment_id: ext, post_id: 'fb_post_77201' }));
  const gone = await waitFor(() => sql(`select count(*) from "Comment" where "externalCommentId"='${ext}'`) === '0');
  check('remove from owning Page hard-deletes', Boolean(gone));
}

// ---------------------------------------------------------------- comments awaiting deletion are hidden
{
  const id = sql(`select c.id from "Comment" c where c."parentCommentId" is null and c."isFromBrand"=false order by c."publishedAt" desc limit 1`);
  const before = await req('/api/comments?queue=ALL&limit=100');
  sql(`update "Comment" set "missingSinceAt"=now() where id='${id}'`);
  const after = await req('/api/comments?queue=ALL&limit=100');
  check('comment Meta reports missing is hidden from the inbox during the grace period', before.json.comments.some((c) => c.id === id) && !after.json.comments.some((c) => c.id === id));
  sql(`update "Comment" set "missingSinceAt"=null where id='${id}'`);
}

// ---------------------------------------------------------------- inbox actions
{
  const ids = sql(`select c.id from "Comment" c join "CommentTriage" t on t."commentId"=c.id where c."isFromBrand"=false order by c."createdAt" limit 3`).split('\n');
  const tone = await post(`/api/comments/${ids[0]}/tone`, { tone: 'shorter' });
  check('tone rewrite (fallback) → 200', tone.status === 200 && tone.json?.aiDraftReply, (tone.json?.aiDraftReply || '').slice(0, 80));
  check('fallback tone draft has no hard-coded aetherai.io link (M-10)', !(tone.json?.aiDraftReply || '').includes('aetherai.io'), (tone.json?.aiDraftReply || '').slice(0, 120));
  const badTone = await post(`/api/comments/${ids[0]}/tone`, { tone: 'rude' });
  check('invalid tone → 400', badTone.status === 400);
  const vis = await post(`/api/comments/${ids[1]}/visibility`, { isHidden: true });
  check('hide comment (mock Graph) → 200', vis.status === 200 && vis.json?.isHidden === true);
  sql(`update "CommentTriage" set status='NEEDS_REPLY', "respondedAt"=null, "respondedBy"=null where "commentId"='${ids[2]}'`);
  const bulk = await post('/api/comments/bulk', { ids: [ids[2], 'not-a-real-id'], action: 'mark_ignored' });
  check('bulk mark_ignored → 200, skips foreign id', bulk.status === 200 && bulk.json?.affected === 1 && bulk.json?.skipped === 1, JSON.stringify(bulk.json));
  const again = await post('/api/comments/bulk', { ids: [ids[2]], action: 'mark_ignored' });
  check('bulk repeat on already-ignored row reports 0 affected (L-3)', again.json?.affected === 0, JSON.stringify(again.json));
  const ov = sql(`select count(*) from "TriageOverride" where "commentId"='${ids[2]}' and field='status'`);
  check('bulk status change writes a TriageOverride row (L-3)', Number(ov) >= 1, `override rows=${ov}`);
  const bulkBad = await post('/api/comments/bulk', { ids: Array.from({ length: 51 }, (_, i) => `id${i}`), action: 'hide' });
  check('bulk >50 ids → 400', bulkBad.status === 400);
  const del = await req(`/api/comments/${ids[2]}`, { method: 'DELETE' });
  check('delete comment (mock Graph) → 200', del.status === 200);
  const del404 = await req(`/api/comments/00000000-0000-0000-0000-000000000000`, { method: 'DELETE' });
  check('delete unknown comment → 404', del404.status === 404);
  const badJson = await post(`/api/comments/${ids[0]}/triage`, '{not json');
  check('malformed JSON → 400', badJson.status === 400);
}

// ---------------------------------------------------------------- simulator
for (const scenario of ['paid_ad_lead', 'product_question', 'support_complaint', 'native_reply_sync', 'gdpr_deletion']) {
  const r = await post('/api/webhooks/simulate', { scenario });
  check(`simulator ${scenario}`, r.status === 200 && r.json?.success, `result=${JSON.stringify(r.json?.result?.status ?? r.json?.message)}`);
}

{
  const posts = sql(`select p."externalPostId" from "Post" p join "PlatformAccount" a on a.id=p."accountId" where p."externalPostId" like 'sim_post_%' and p."externalPostId" not like 'sim_post_' || a."externalAccountId" || '%'`);
  check('simulator posts belong to the account they claim (M-7)', posts === '', posts);
}

// ---------------------------------------------------------------- settings
{
  const bad = await post('/api/settings', { brandName: '', toneGuidelines: 'x', prohibitedPhrases: 'a', escalationRules: 'x' });
  check('settings validation → 400', bad.status === 400);
  const ok = await post('/api/settings', { brandName: 'Audit Brand', toneGuidelines: 'Friendly', prohibitedPhrases: 'foo, bar', signOffStyle: '— Team', escalationRules: 'Legal threats' });
  check('settings update → 200', ok.status === 200 && ok.json?.brandVoice?.brandName === 'Audit Brand');
}

// ---------------------------------------------------------------- insights
{
  const r = await post('/api/insights/generate', {});
  check('insights generate → 200', r.status === 200, `count=${r.json?.count}`);
  const g = await req('/api/insights');
  const ev = (g.json?.clusters || []).flatMap((c) => c.evidence || []);
  check('insights evidence is redacted (no author names)', !ev.some((e) => 'authorName' in e), `evidence items=${ev.length}`);
  const embedded = sql(`select count(*) from "Comment" where embedding is not null`);
  console.log(`INFO  embeddings stored: ${embedded}`);
}

// ---------------------------------------------------------------- cron
{
  check('cron without auth → 401', (await req('/api/cron/reconcile')).status === 401);
  check('cron wrong secret → 401', (await req('/api/cron/reconcile', { headers: { authorization: 'Bearer nope' } })).status === 401);
  const ok = await req('/api/cron/reconcile', { headers: { authorization: `Bearer ${CRON}` } });
  check('cron with secret → 200', ok.status === 200, JSON.stringify({ checked: ok.json?.checked, deleted: ok.json?.deleted, mockMode: ok.json?.mockMode }));
}

// ---------------------------------------------------------------- inngest endpoint exposure
{
  const r = await req('/api/inngest');
  check('GET /api/inngest in direct mode → 503 with explanation (M-3)', r.status === 503 && r.json?.queueMode === 'direct', `status=${r.status} body=${r.text.slice(0, 160)}`);
  const h = await req('/api/health');
  check('health reports queueMode/metaMode/aiMode', h.json?.queueMode === 'direct' && h.json?.metaMode === 'demo' && Boolean(h.json?.aiMode), JSON.stringify({ q: h.json?.queueMode, m: h.json?.metaMode, a: h.json?.aiMode }));
}

// ---------------------------------------------------------------- rate limits
{
  const id = sql(`select c.id from "Comment" c join "CommentTriage" t on t."commentId"=c.id limit 1`);
  let limited = 0;
  for (let i = 0; i < 22; i++) {
    const r = await post(`/api/comments/${id}/tone`, { tone: 'empathetic' });
    if (r.status === 429) limited++;
  }
  check('tone endpoint rate-limited (20/min)', limited > 0, `429s=${limited}`);
  const windows = Number(sql(`select count(*) from "RateLimitWindow" where key like 'comment.tone:%'`));
  check('rate limit is counted in Postgres (shared across instances)', windows >= 1, `RateLimitWindow rows=${windows}`);
}

// ---------------------------------------------------------------- audit trail
{
  const counts = sql(`select action, count(*) from "AuditLog" group by action order by action`);
  console.log('INFO  audit log actions:\n' + counts.split('\n').map((l) => '      ' + l).join('\n'));
}

console.log(`\n${results.length - failures}/${results.length} checks passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
