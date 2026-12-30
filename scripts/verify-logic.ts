/**
 * Standalone checks for the pure decision rules behind the audit fixes:
 * reconcile safety (B-2), re-triage and follow-ups (H-1/H-3/M-1), the
 * deterministic classifier (L-5), draft links (M-10), fallback reply copy and
 * webhook verbs (H-2).
 *
 * Run: npm run verify:logic
 * Exits 1 on any failed assertion. No test framework or database required.
 * Relative imports only: ts-node does not resolve the `@/` alias.
 */
import { TriageStatus, PriorityLevel } from '@prisma/client';
import {
  resolveInitialStatus,
  planRetriage,
  parentStatusAfterFollowUp,
  shouldMarkParentAnswered,
  higherPriority,
} from '../src/lib/workers/triage-policy';
import {
  classifyLookupError,
  tripsCircuitBreaker,
  isPastGrace,
  readReconcileLimits,
} from '../src/lib/reconcile-policy';
import { runDeterministicTriage, phraseMatcher } from '../src/lib/ai/deterministic-triage';
import { allowedLinksPrompt, brandCta } from '../src/lib/brand-links';
import { firstName, rewriteDraftFallback } from '../src/lib/ai/fallback-copy';
import { toVerb } from '../src/lib/services/meta-webhook-parser';
import { isFreshSignature, buildUserSigPayload } from '../src/lib/auth/header-sig';
import { pageCsp, API_CSP } from '../src/lib/csp';
import { isCrossSiteWrite } from '../src/lib/csrf';
import { isAmbiguousNetworkError, MetaGraphError, MetaRateLimitCooldownError } from '../src/lib/services/meta-errors';

let failures = 0;
let passes = 0;

function check(label: string, ok: boolean, detail?: unknown) {
  if (ok) {
    passes += 1;
    return;
  }
  failures += 1;
  console.error(`  ✗ ${label}${detail !== undefined ? `\n      got: ${JSON.stringify(detail)}` : ''}`);
}

// ---------------------------------------------------------------------------
console.log('Reconcile: lookup error classification (B-2)');
check('404 is missing', classifyLookupError({ status: 404 }) === 'missing');
check('code 100 / subcode 33 is missing', classifyLookupError({ status: 400, code: 100, subcode: 33 }) === 'missing');
check('code 190 (bad token) is unknown', classifyLookupError({ status: 400, code: 190 }) === 'unknown');
check('code 10 (permission) is unknown', classifyLookupError({ status: 403, code: 10 }) === 'unknown');
check('code 200 (permission) is unknown', classifyLookupError({ status: 403, code: 200 }) === 'unknown');
check('code 100 with another subcode is unknown', classifyLookupError({ status: 400, code: 100, subcode: 2018218 }) === 'unknown');
check('5xx is unknown', classifyLookupError({ status: 500 }) === 'unknown');

console.log('Reconcile: circuit breaker and grace period');
const limits = readReconcileLimits({});
check('defaults: 20% ratio, 5 minimum, 24h grace', limits.maxMissingRatio === 0.2 && limits.minMissingForRatio === 5 && limits.graceMinutes === 1440, limits);
check('env overrides are read', readReconcileLimits({ RECONCILE_DELETE_GRACE_MINUTES: '0', RECONCILE_MAX_MISSING_RATIO: '0.5' }).graceMinutes === 0);
check('invalid env falls back to default', readReconcileLimits({ RECONCILE_MAX_MISSING_RATIO: '7' }).maxMissingRatio === 0.2);
check('20 of 20 missing trips the breaker (the audit repro)', tripsCircuitBreaker(20, 20, limits));
check('19 of 20 missing trips the breaker', tripsCircuitBreaker(20, 19, limits));
check('2 of 20 missing does not trip', !tripsCircuitBreaker(20, 2, limits));
check('4 of 4 missing is below the minimum count, so no trip', !tripsCircuitBreaker(4, 4, limits));
check('6 of 10 missing trips', tripsCircuitBreaker(10, 6, limits));
const now = new Date('2026-12-29T12:00:00Z');
check('never-marked comment is not past grace', !isPastGrace(null, now, limits));
check('marked 1h ago is not past a 24h grace', !isPastGrace(new Date(now.getTime() - 3600_000), now, limits));
check('marked 25h ago is past a 24h grace', isPastGrace(new Date(now.getTime() - 25 * 3600_000), now, limits));

// ---------------------------------------------------------------------------
console.log('Triage: initial status');
const base = { requiresHumanReply: true, escalate: false, category: 'PRODUCT_QUESTION', priority: 'P2_HIGH', draftReply: 'hi' };
check('draft → DRAFT_READY', resolveInitialStatus(base, '') === TriageStatus.DRAFT_READY);
check('no draft → NEEDS_REPLY', resolveInitialStatus({ ...base, draftReply: null }, '') === TriageStatus.NEEDS_REPLY);
check('no reply needed → IGNORED', resolveInitialStatus({ ...base, requiresHumanReply: false }, '') === TriageStatus.IGNORED);
check('escalate flag → ESCALATED', resolveInitialStatus({ ...base, escalate: true }, '') === TriageStatus.ESCALATED);

console.log('Triage: re-triage keeps human decisions (H-1)');
const answered = {
  status: TriageStatus.ANSWERED,
  priority: PriorityLevel.P4_LOW,
  category: 'GENERAL_CHAT',
  aiPriority: PriorityLevel.P2_HIGH,
  aiCategory: 'PRODUCT_QUESTION',
  respondedAt: new Date(),
};
const fresh = { priority: PriorityLevel.P1_CRITICAL, category: 'COMPLAINT_SUPPORT', status: TriageStatus.ESCALATED };
const p1 = planRetriage(answered, { statusTouched: false, priorityTouched: false, categoryTouched: false }, fresh);
check('answered thread keeps its status', p1.status === undefined, p1);
check('human-changed priority (≠ AI value) is kept', p1.priority === undefined, p1);
check('human-changed category (≠ AI value) is kept', p1.category === undefined, p1);
const untouched = { ...answered, status: TriageStatus.DRAFT_READY, priority: PriorityLevel.P2_HIGH, category: 'PRODUCT_QUESTION', respondedAt: null };
const p2 = planRetriage(untouched, { statusTouched: false, priorityTouched: false, categoryTouched: false }, fresh);
check('untouched triage takes the fresh values', p2.status === TriageStatus.ESCALATED && p2.priority === PriorityLevel.P1_CRITICAL && p2.category === 'COMPLAINT_SUPPORT', p2);
const p3 = planRetriage(untouched, { statusTouched: true, priorityTouched: true, categoryTouched: false }, fresh);
check('TriageOverride rows protect status and priority', p3.status === undefined && p3.priority === undefined && p3.category === 'COMPLAINT_SUPPORT', p3);

console.log('Triage: follow-ups reopen the thread (H-3) and echoes keep attribution (M-1)');
check('escalated follow-up escalates an answered thread', parentStatusAfterFollowUp(TriageStatus.ANSWERED, TriageStatus.ESCALATED) === TriageStatus.ESCALATED);
check('needs-reply follow-up reopens an answered thread', parentStatusAfterFollowUp(TriageStatus.ANSWERED, TriageStatus.NEEDS_REPLY) === TriageStatus.NEEDS_REPLY);
check('draft-ready follow-up reopens an ignored thread', parentStatusAfterFollowUp(TriageStatus.IGNORED, TriageStatus.DRAFT_READY) === TriageStatus.DRAFT_READY);
check('ignored follow-up leaves the thread alone', parentStatusAfterFollowUp(TriageStatus.ANSWERED, TriageStatus.IGNORED) === null);
check('open thread is not downgraded by a lesser follow-up', parentStatusAfterFollowUp(TriageStatus.ESCALATED, TriageStatus.NEEDS_REPLY) === null);
check('escalated follow-up escalates an open thread', parentStatusAfterFollowUp(TriageStatus.DRAFT_READY, TriageStatus.ESCALATED) === TriageStatus.ESCALATED);
check('echo does not re-stamp an answered parent', shouldMarkParentAnswered(TriageStatus.ANSWERED) === false);
check('echo marks an open parent answered', shouldMarkParentAnswered(TriageStatus.NEEDS_REPLY) === true);
check('higherPriority picks P1 over P4', higherPriority(PriorityLevel.P4_LOW, PriorityLevel.P1_CRITICAL) === PriorityLevel.P1_CRITICAL);

// ---------------------------------------------------------------------------
console.log('Deterministic classifier: word boundaries (L-5)');
const bv = { brandName: 'Acme', toneGuidelines: '', prohibitedPhrases: [], escalationRules: '' };
const classify = (body: string, links = {}) =>
  runDeterministicTriage({ postCaption: '', commentBody: body, authorName: 'Sam', brandVoice: { ...bv, ...links } });
check('"non-profit" is not spam', classify('We are a non-profit, do you offer discounts?').category !== 'SPAM_TROLL', classify('We are a non-profit, do you offer discounts?').category);
check('real crypto spam is still spam', classify('DM me to double your crypto profit').category === 'SPAM_TROLL');
check('"capital" does not match "api"', !phraseMatcher(['api'])('our capital city'));
check('"download" does not match "down"', !phraseMatcher(['down'])('where can I download it'));
check('"site is down" matches "down"', phraseMatcher(['down'])('the site is down'));
check('"dm @" still matches with its symbol', phraseMatcher(['dm @'])('dm @cryptoking now'));
check('"500%" still matches', phraseMatcher(['500%'])('guaranteed 500% returns'));
check('pricing question is a lead', classify('How much is the enterprise plan?').category === 'LEAD_ENQUIRY');

console.log('Draft links (M-10)');
const lead = classify('What is your pricing?');
check('no configured links → no URL or email in the draft', !/https?:\/\/|@|aether/i.test(lead.draftReply ?? ''), lead.draftReply);
const leadWithLink = classify('What is your pricing?', { bookingUrl: 'https://acme.example/book' });
check('configured booking link is used', (leadWithLink.draftReply ?? '').includes('https://acme.example/book'), leadWithLink.draftReply);
const complaint = classify('Your app is broken and I want a refund', { supportEmail: 'help@acme.example' });
check('configured support email is used', (complaint.draftReply ?? '').includes('help@acme.example'), complaint.draftReply);
check('prompt forbids links when none are configured', allowedLinksPrompt({}).includes('never include any URL'));
check('prompt lists configured links', allowedLinksPrompt({ docsUrl: 'https://docs.acme.example' }).includes('https://docs.acme.example'));
check('CTA without links invites a DM', brandCta({}).booking.includes('direct message'));

// ---------------------------------------------------------------------------
console.log('Fallback reply copy (no model)');
check('first name from a full name', firstName('Nina Kowalski') === 'Nina');
check('title skipped before a first name', firstName('Dr. Oliver Scott') === 'Oliver');
check('title kept with a lone surname', firstName('Mr Bean') === 'Mr Bean');
check('handles are not used as names', firstName('hannahlee.bakes') === '' && firstName('user_99') === '');
const signed = classify('How much is a subscription?', { signOffStyle: 'Cheers, the team' }).draftReply ?? '';
check('classifier drafts greet by first name', classify('How much?').draftReply?.startsWith('Hi Sam,') === true, classify('How much?').draftReply);
check('classifier drafts end with the brand sign-off', signed.endsWith('Cheers, the team'), signed);
const STOCK = /delighted|truly sorry|apologise for the inconvenience|prioritising your report|great question|🙌/i;
const allDrafts = ['How much?', 'It is broken', 'Does it work with X?', 'Love it, brilliant', 'see you there'].map((b) => classify(b).draftReply ?? '');
check('classifier drafts avoid stock phrases', allDrafts.every((d) => !STOCK.test(d)), allDrafts.find((d) => STOCK.test(d)));
const fctx = { authorName: 'Gareth Hughes', category: 'COMPLAINT_SUPPORT', sentiment: 'NEGATIVE', signOffStyle: 'Cheers, the team', links: { bookingUrl: 'https://acme.example/book' } };
const gareth = 'Hi Gareth, sorry about this. We will refund the second payment. Could you DM us your order number? Cheers, the team';
const warm = rewriteDraftFallback(gareth, 'empathetic', fctx);
check('Warmer keeps the draft content', warm.includes('We will refund the second payment.') && warm.includes('order number'), warm);
check('Warmer is stable when pressed twice', rewriteDraftFallback(warm, 'empathetic', fctx) === warm, warm);
check('Warmer keeps one sign-off', warm.split('Cheers, the team').length === 2, warm);
const short = rewriteDraftFallback('Hi Nina, thanks for getting in touch. We do. Book at https://acme.example/book and we can talk. Cheers, the team', 'shorter', { ...fctx, authorName: 'Nina', category: 'LEAD_ENQUIRY' });
check('Shorter drops filler but keeps the link', !/getting in touch/.test(short) && short.includes('https://acme.example/book'), short);
const withCta = rewriteDraftFallback('Hi Sam, yes we do. Cheers, the team', 'cta', { ...fctx, authorName: 'Sam', category: 'PRODUCT_QUESTION' });
check('Add call to action inserts the booking link before the sign-off', withCta === 'Hi Sam, yes we do. You can book a call with us at https://acme.example/book. Cheers, the team', withCta);
check('Add call to action is a no-op when the link is already there', rewriteDraftFallback(withCta, 'cta', fctx) === withCta);
check('a rewrite of an empty draft starts one', rewriteDraftFallback('', 'shorter', { ...fctx, links: {} }).length > 0);

// ---------------------------------------------------------------------------
console.log('Webhook verbs (H-2)');
check('unhide is its own verb', toVerb('unhide') === 'unhide');
check('hide is kept', toVerb('hide') === 'hide');
check('"edit" alias maps to edited', toVerb('edit') === 'edited');
check('unknown verb falls back to add', toVerb('block') === 'add');

// ---------------------------------------------------------------------------
console.log('Signed identity headers and CSP');
const nowMs = Date.parse('2026-12-30T12:00:00Z');
const sec = (offset: number) => String(Math.floor(nowMs / 1000) + offset);
check('signature from 10s ago is fresh', isFreshSignature(sec(-10), nowMs));
check('signature from 6 minutes ago is stale', !isFreshSignature(sec(-360), nowMs));
check('signature far in the future is rejected', !isFreshSignature(sec(120), nowMs));
check('missing or malformed timestamp is rejected', !isFreshSignature(null, nowMs) && !isFreshSignature('abc', nowMs) && !isFreshSignature('', nowMs));
check('timestamp is part of the signed payload', buildUserSigPayload({ email: 'a@b.c', provider: 'none', ts: '1' }) !== buildUserSigPayload({ email: 'a@b.c', provider: 'none', ts: '2' }));
const prodCsp = pageCsp('abc123', false);
check("production page CSP: nonce + strict-dynamic, no unsafe-inline/unsafe-eval scripts", /script-src 'self' 'nonce-abc123' 'strict-dynamic';/.test(prodCsp) && !/script-src[^;]*unsafe/.test(prodCsp), prodCsp);
check("dev page CSP allows unsafe-eval (React dev tooling)", pageCsp('x', true).includes("'unsafe-eval'"));
check("API CSP allows nothing", API_CSP.startsWith("default-src 'none'"));

// ---------------------------------------------------------------------------
console.log('Cross-site request guard (CSRF)');
const host = ['desk.example.com', null];
const csrf = (method: string, secFetchSite: string | null, origin: string | null, hosts = host) =>
  isCrossSiteWrite({ method, secFetchSite, origin, hosts });
check('cross-site POST is blocked', csrf('POST', 'cross-site', 'https://evil.example'));
check('same-site (sibling subdomain) POST is blocked', csrf('POST', 'same-site', 'https://blog.example.com'));
check('same-origin POST is allowed', !csrf('POST', 'same-origin', 'https://desk.example.com'));
check('user-initiated (Sec-Fetch-Site: none) is allowed', !csrf('POST', 'none', null));
check('cross-site GET is not a write', !csrf('GET', 'cross-site', 'https://evil.example'));
check('DELETE is guarded too', csrf('DELETE', 'cross-site', null));
check('no Sec-Fetch-Site: foreign Origin is blocked', csrf('POST', null, 'https://evil.example'));
check('no Sec-Fetch-Site: matching Origin is allowed', !csrf('POST', null, 'https://desk.example.com'));
check('no Sec-Fetch-Site: Origin matching X-Forwarded-Host is allowed', !csrf('POST', null, 'https://desk.example.com', ['app.internal:3005', 'desk.example.com']));
check('Origin "null" is blocked', csrf('POST', null, 'null'));
check('non-browser client (no Sec-Fetch-Site, no Origin) is left to auth', !csrf('POST', null, null));

// ---------------------------------------------------------------------------
console.log('Reply publishing: unclear failures are never retried blindly');
const timeout = new Error('The operation was aborted due to timeout');
timeout.name = 'TimeoutError';
check('timeout is ambiguous', isAmbiguousNetworkError(timeout));
check('dropped connection (fetch TypeError) is ambiguous', isAmbiguousNetworkError(new TypeError('fetch failed')));
check('Meta 5xx is ambiguous', isAmbiguousNetworkError(new MetaGraphError('boom', 500)));
check('Meta 4xx is a clear refusal', !isAmbiguousNetworkError(new MetaGraphError('bad token', 400)));
check('local rate-limit cooldown is a clear refusal', !isAmbiguousNetworkError(new MetaRateLimitCooldownError(Date.now() + 1000)));

// ---------------------------------------------------------------------------
console.log('');
if (failures > 0) {
  console.error(`FAILED: ${failures} assertion(s) failed, ${passes} passed.`);
  process.exit(1);
}
console.log(`OK: ${passes} assertions passed.`);
