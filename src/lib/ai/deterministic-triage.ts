import type { TriageInput, TriageResult } from './triage-agent';
import { brandCta } from '../brand-links';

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
  const cta = brandCta(input.brandVoice);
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
      reasoning: 'Suspected unsolicited promotional or phishing bot.',
      extractedTopicTags: ['spam', 'unsolicited'],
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
      reasoning: 'High-intent commercial enquiry requesting pricing, demo, or tier information.',
      extractedTopicTags: ['pricing', 'lead-intent', input.isPaidAd ? 'ad-conversion' : 'organic-inbound'],
      draftReply: `Hello ${input.authorName}! Thank you for reaching out to ${input.brandVoice.brandName}. We would be delighted to share pricing and options tailored to your team. ${cta.booking}`,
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
      reasoning: isUrgent
        ? 'Urgent customer support issue or service disruption reported.'
        : 'Customer service complaint requiring empathetic investigation.',
      extractedTopicTags: ['support-issue', 'customer-service'],
      draftReply: `Hi ${input.authorName}, we are truly sorry to hear this and apologise for the inconvenience caused. Our team is prioritising your report right now. ${cta.support}`,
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
      reasoning: 'Product functionality, capability, or integration inquiry regarding post context.',
      extractedTopicTags: ['product-inquiry', 'capability'],
      draftReply: `Hi ${input.authorName}! Great question, thanks for asking. ${cta.docs}`,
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
      reasoning: 'Positive community sentiment and appreciation.',
      extractedTopicTags: ['customer-praise', 'brand-love'],
      draftReply: `Thank you so much, ${input.authorName}! We really appreciate the kind feedback and support 🙌`,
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
      reasoning: 'Brief reaction or emoji-only response.',
      extractedTopicTags: ['social-reaction'],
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
    reasoning: 'General community discussion and comment thread engagement.',
    extractedTopicTags: ['community-chat'],
    draftReply: `Thanks for sharing your thoughts, ${input.authorName}!`,
  };
}
