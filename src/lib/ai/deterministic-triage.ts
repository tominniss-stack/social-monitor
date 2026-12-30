import type { TriageInput, TriageResult } from './triage-agent';
import { baseDraft, withSignOff } from './fallback-copy';

/*
 * Rule-based classifier used when no OpenAI key is configured, the daily LLM
 * budget is spent, or the API fails. Relative imports only, so
 * `scripts/verify-logic.ts` can run it under ts-node.
 */

/**
 * Word-boundary phrase matcher (L-5). Plain substring matching misfired:
 * "api" matched "capital", "profit" matched "non-profit", "down" matched "download".
 * Patterns that start or end with a non-word character (e.g. "dm @", "500%") are
 * anchored only on their word-character side.
 */
const escapeRegex = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function phraseMatcher(patterns: string[]): (text: string) => boolean {
  const parts = patterns.map((p) => {
    const start = /^\w/.test(p) ? '\\b' : '';
    const end = /\w$/.test(p) ? '\\b' : '';
    return `${start}${escapeRegex(p)}${end}`;
  });
  const re = new RegExp(parts.join('|'), 'i');
  return (text) => re.test(text);
}

/** Deterministic rule-based classifier matching the spec's taxonomy rules. */
export function runDeterministicTriage(input: TriageInput): TriageResult {
  const text = input.commentBody.toLowerCase();
  // Drafts are a plain starting point in the brand's sign-off; a person edits before sending.
  const draft = (category: string) =>
    withSignOff(
      baseDraft({ authorName: input.authorName, category, links: input.brandVoice }),
      input.brandVoice.signOffStyle
    );
  // "non-profit", "nonprofit" etc. are organisations, not spam.
  const spamText = text.replace(/\bnon-?profits?\b/g, ' ');

  // 1. Check for Spam / Crypto / Trolls
  const spamPatterns = [
    'dm @',
    'crypto',
    'profit',
    'click the link',
    'telegram',
    'whatsapp me',
    'forex',
    'invest $',
    '500%',
    'free money',
    'dm me to',
  ];
  if (phraseMatcher(spamPatterns)(spamText)) {
    return {
      priority: 'P4_LOW',
      category: 'SPAM_TROLL',
      sentiment: 'NEUTRAL',
      requiresHumanReply: false,
      escalate: false,
      reasoning: 'Looks like spam: a money-making offer, a scam or a bot.',
      extractedTopicTags: ['spam'],
      draftReply: null,
    };
  }

  // 2. Check for Lead / Buying Intent (P1_CRITICAL)
  const leadPatterns = [
    'pricing',
    'price',
    'how much',
    'cost',
    'quote',
    'demo',
    'enterprise',
    'buy',
    'purchase',
    'seats',
    'white-label',
    'hire',
    'licensing',
    'sales team',
    'contract',
  ];
  if (phraseMatcher(leadPatterns)(text)) {
    return {
      priority: 'P1_CRITICAL',
      category: 'LEAD_ENQUIRY',
      sentiment: /\b(not|expensive)\b/.test(text) ? 'NEUTRAL' : 'POSITIVE',
      requiresHumanReply: true,
      escalate: false,
      reasoning: input.isPaidAd ? 'Asks about price, a quote or buying, on a paid ad.' : 'Asks about price, a quote or buying.',
      extractedTopicTags: input.isPaidAd ? ['pricing', 'paid-ad'] : ['pricing'],
      draftReply: draft('LEAD_ENQUIRY'),
    };
  }

  // 3. Check for Complaints / Support / Issues (P1_CRITICAL or P2_HIGH)
  const complaintPatterns = [
    'broken',
    'not working',
    'outage',
    'error',
    'failed',
    'ticket',
    'terrible',
    'frustrated',
    'bug',
    'down',
    'disconnect',
    'disappointed',
    'refund',
    'scam',
    'charge',
  ];
  if (phraseMatcher(complaintPatterns)(text)) {
    const isUrgent = phraseMatcher(['urgently', 'urgent', 'outage', 'ticket', 'hours ago'])(text);
    return {
      priority: isUrgent ? 'P1_CRITICAL' : 'P2_HIGH',
      category: 'COMPLAINT_SUPPORT',
      sentiment: 'NEGATIVE',
      requiresHumanReply: true,
      escalate: isUrgent,
      reasoning: isUrgent ? 'Reports a problem and says or implies it is urgent.' : 'Reports a problem or is unhappy about something.',
      extractedTopicTags: isUrgent ? ['problem', 'urgent'] : ['problem'],
      draftReply: draft('COMPLAINT_SUPPORT'),
    };
  }

  // 4. Check for Product Questions (P2_HIGH)
  const questionPatterns = [
    'how do',
    'can this',
    'does this',
    'support',
    'integration',
    'feature',
    'compatible',
    'work with',
    'api',
    'webhook',
    'roadmap',
    'available',
    'when will',
    'zapier',
    'hubspot',
  ];
  if (phraseMatcher(questionPatterns)(text) || text.includes('?')) {
    return {
      priority: 'P2_HIGH',
      category: 'PRODUCT_QUESTION',
      sentiment: 'NEUTRAL',
      requiresHumanReply: true,
      escalate: false,
      reasoning: 'Asks a question the team needs to answer.',
      extractedTopicTags: ['question'],
      draftReply: draft('PRODUCT_QUESTION'),
    };
  }

  // 5. Check for Praise (P3_STANDARD)
  const praisePatterns = ['love', 'great', 'awesome', 'amazing', 'best', 'incredible', 'congrats', 'congratulations', 'well done', 'brilliant'];
  if (phraseMatcher(praisePatterns)(text)) {
    return {
      priority: 'P3_STANDARD',
      category: 'PRAISE',
      sentiment: 'POSITIVE',
      requiresHumanReply: false,
      escalate: false,
      reasoning: 'Positive feedback. No reply needed.',
      extractedTopicTags: ['praise'],
      draftReply: draft('PRAISE'),
    };
  }

  // 6. Check for Emoji-only or short reaction (P4_LOW)
  if (text.length <= 6 || /^[\p{Extended_Pictographic}\s]+$/u.test(text.trim())) {
    return {
      priority: 'P4_LOW',
      category: 'GENERAL_CHAT',
      sentiment: 'NEUTRAL',
      requiresHumanReply: false,
      escalate: false,
      reasoning: 'A short reaction or emoji. No reply needed.',
      extractedTopicTags: ['reaction'],
      draftReply: null,
    };
  }

  // Default: General Chat (P3_STANDARD)
  return {
    priority: 'P3_STANDARD',
    category: 'GENERAL_CHAT',
    sentiment: 'NEUTRAL',
    requiresHumanReply: false,
    escalate: false,
    reasoning: 'General chat. No reply needed.',
    extractedTopicTags: ['chat'],
    draftReply: draft('GENERAL_CHAT'),
  };
}
