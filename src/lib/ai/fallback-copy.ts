import { brandCta, type BrandLinks } from '../brand-links';

/*
 * Reply text used when no model is available (no OpenAI key, budget spent, API
 * failure): the keyword classifier's drafts and the Shorter / Warmer / Add call
 * to action buttons. Plain, short and editable: a starting point for a person,
 * never a finished answer. Relative imports only, so `scripts/verify-logic.ts`
 * can run it under ts-node.
 */

export type FallbackTone = 'shorter' | 'empathetic' | 'cta';

export interface FallbackContext {
  authorName: string;
  category?: string | null;
  sentiment?: string | null;
  signOffStyle?: string | null;
  links: BrandLinks;
}

const TITLES = /^(dr|mr|mrs|ms|mx|miss|prof|sir|dame)\.?$/i;

/** "Dr. Oliver Scott" → "Oliver". Handles ("hannah.bakes", "user_99") → "" (greet without a name). */
export function firstName(authorName: string): string {
  const parts = (authorName || '').trim().split(/\s+/).filter(Boolean);
  // "Mr Bean" → "Mr Bean"; "Dr. Oliver Scott" → "Oliver"
  if (parts.length === 2 && TITLES.test(parts[0]) && !/[._@\d]/.test(parts[1])) return `${parts[0]} ${parts[1]}`;
  const first = parts.find((p) => !TITLES.test(p)) ?? '';
  if (!first || /[._@\d]/.test(first) || first.length > 20) return '';
  return first;
}

const hi = (first: string) => (first ? `Hi ${first}` : 'Hi there');

/** Appends the brand's sign-off, if one is configured. */
export function withSignOff(text: string, signOffStyle?: string | null): string {
  const s = signOffStyle?.trim();
  return s ? `${text} ${s}` : text;
}

/** A first draft for a comment with no draft yet, by category. */
export function baseDraft(ctx: FallbackContext): string {
  const first = firstName(ctx.authorName);
  const cta = brandCta(ctx.links);
  switch (ctx.category) {
    case 'LEAD_ENQUIRY':
      return `${hi(first)}, thanks for asking. It depends on what you need, so it's easiest to talk it through. ${cta.booking}`;
    case 'COMPLAINT_SUPPORT':
      return `${hi(first)}, sorry about this. ${cta.support}`;
    case 'PRAISE':
      return first ? `Thanks ${first}, that's lovely to hear.` : `Thank you, that's lovely to hear.`;
    case 'PRODUCT_QUESTION':
      return `${hi(first)}, thanks for asking. ${cta.docs}`;
    default:
      return first ? `Thanks for the comment, ${first}.` : 'Thanks for the comment.';
  }
}

// ---------------------------------------------------------------------------
// Rewrites of an existing draft
// ---------------------------------------------------------------------------

const SALUTATION = /^(hi|hello|hey|dear)(\s+[^,.!?\s]+){0,3}\s*[,!.]\s*/i;
const SIGN_OFF = /^((((many )?thanks|cheers|best( wishes)?|kind regards|regards|all the best|warm(est)? regards)\b)|[—–-])[^.!?]*$/i;

/** Openers with no content of their own (including the ones `warmer` writes), so rewrites can replace them. */
const KNOWN_PLEASANTRIES = new Set([
  'thanks for getting in touch',
  'thank you for getting in touch',
  'thanks for reaching out',
  'thank you for reaching out',
  'thanks for asking',
  'lovely to hear from you, and thanks for asking',
  'thanks so much for your comment',
  'thanks so much for thinking of us',
  'thank you for letting us know',
  "thank you for letting us know, and we're really sorry",
  'thanks for the comment',
  'thank you for your comment',
  'thanks for your message',
  'great question',
  'good question',
]);
function isPleasantry(sentence: string): boolean {
  const norm = sentence.toLowerCase().replace(/[.!?]+$/, '').trim();
  if (KNOWN_PLEASANTRIES.has(norm)) return true;
  // "Thank you so much, Marcus." / "Thanks so much!" — thanks and nothing else
  return /^(thanks|thank you|many thanks)\b/.test(norm) && norm.split(/\s+/).length <= 5;
}
const APOLOGY = /\b(sorry|apologi[sz]e|apologies)\b/i;
/** Words that can safely start lower-case after "Hi Name," */
const LOWERABLE = /^(We|We're|We'll|We've|Our|You|You're|Your|Yes|No|It|It's|The|There|There's|That|This|If|Could|Can|Please|Sorry|Thanks|Thank|Good|Great|Absolutely|Of)\b/;

interface ParsedDraft {
  salutation: string;
  sentences: string[];
  signOff: string;
}

function parseDraft(draft: string, signOffStyle?: string | null): ParsedDraft {
  let body = draft.trim();
  let signOff = '';
  const configured = signOffStyle?.trim();
  if (configured && body.endsWith(configured)) {
    signOff = configured;
    body = body.slice(0, -configured.length).trim();
  }
  let sentences = body.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  if (!signOff && sentences.length > 1) {
    const last = sentences[sentences.length - 1];
    if (SIGN_OFF.test(last) && last.split(/\s+/).length <= 8) {
      signOff = last;
      sentences = sentences.slice(0, -1);
    }
  }
  let salutation = '';
  if (sentences.length) {
    const m = sentences[0].match(SALUTATION);
    if (m) {
      salutation = m[0].trim().replace(/[!.]$/, ',');
      const rest = sentences[0].slice(m[0].length).trim();
      sentences = rest ? [rest, ...sentences.slice(1)] : sentences.slice(1);
    }
  }
  return { salutation, sentences, signOff };
}

/** Joins "Hi Nina," with the body, lower-casing the next word when that reads naturally. */
function join(opening: string, sentences: string[], signOff: string): string {
  let body = sentences.join(' ');
  if (opening.endsWith(',')) {
    if (LOWERABLE.test(body)) body = body.charAt(0).toLowerCase() + body.slice(1);
  } else {
    body = body.charAt(0).toUpperCase() + body.slice(1);
  }
  return [opening, body, signOff].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

/** Sentences "Shorter" never drops: links, questions to the customer, and promises already made. */
const MUST_KEEP = /https?:\/\/|@[\w-]+\.|\?$|\b(we will|we'll)\b/i;

function shorter(p: ParsedDraft): string {
  const content = p.sentences.filter((s) => !isPleasantry(s));
  const pool = content.length ? content : p.sentences;
  const keep = new Set<number>(pool.map((s, i) => (i === 0 || MUST_KEEP.test(s) ? i : -1)).filter((i) => i >= 0));
  let total = [...keep].reduce((n, i) => n + words(pool[i]), 0);
  for (let i = 0; i < pool.length; i++) {
    if (keep.has(i)) continue;
    if (total + words(pool[i]) > 30) continue;
    keep.add(i);
    total += words(pool[i]);
  }
  return join(p.salutation, pool.filter((_, i) => keep.has(i)), p.signOff);
}

/** "Thanks Marcus, glad you enjoyed it." → "Glad you enjoyed it." (the opener already thanks them). */
const LEADING_THANKS = /^(many thanks|thanks|thank you)( so much)?(\s+[^\s,]+)?\s*,\s*/i;

function warmer(p: ParsedDraft, first: string, ctx: FallbackContext): string {
  const body = p.sentences.filter((s) => !isPleasantry(s));
  if (body.length && LEADING_THANKS.test(body[0])) body[0] = body[0].replace(LEADING_THANKS, '');
  const alreadySorry = body.some((s) => APOLOGY.test(s));
  const negative = ctx.category === 'COMPLAINT_SUPPORT' || ctx.sentiment === 'NEGATIVE';
  let opener: string;
  if (negative) {
    opener = alreadySorry
      ? `${hi(first)}, thank you for letting us know.`
      : `${hi(first)}, thank you for letting us know, and we're really sorry.`;
  } else if (ctx.category === 'PRAISE') {
    opener = first ? `Thank you so much, ${first}.` : 'Thank you so much.';
  } else if (ctx.category === 'LEAD_ENQUIRY') {
    opener = `${hi(first)}, thanks so much for thinking of us.`;
  } else if (ctx.category === 'PRODUCT_QUESTION') {
    opener = `${hi(first)}, lovely to hear from you, and thanks for asking.`;
  } else {
    opener = `${hi(first)}, thanks so much for your comment.`;
  }
  return join(opener, body.filter(Boolean), p.signOff);
}

function addCta(p: ParsedDraft, ctx: FallbackContext, draft: string): string {
  const booking = ctx.links.bookingUrl?.trim();
  const already = booking ? draft.includes(booking) : /direct message/i.test(draft);
  if (already) return draft.trim();
  const cta = brandCta(ctx.links).booking;
  return join(p.salutation, [...p.sentences, cta], p.signOff);
}

/**
 * Applies a rewrite button without a model. Works on the current draft, so the
 * answer a person (or the model) wrote is kept; with no draft it starts one.
 */
export function rewriteDraftFallback(draft: string, tone: FallbackTone, ctx: FallbackContext): string {
  const first = firstName(ctx.authorName);
  const current = draft.trim() || withSignOff(baseDraft(ctx), ctx.signOffStyle);
  const parsed = parseDraft(current, ctx.signOffStyle);
  if (tone === 'shorter') return shorter(parsed);
  if (tone === 'empathetic') return warmer(parsed, first, ctx);
  return addCta(parsed, ctx, current);
}
