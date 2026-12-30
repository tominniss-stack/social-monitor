/**
 * Pure helpers for links in drafted replies (M-10). No Prisma / Next.js imports,
 * so the deterministic classifier and `scripts/verify-logic.ts` can use them.
 */

/** Links a draft reply may use. Anything absent here must not appear in a draft. */
export interface BrandLinks {
  bookingUrl?: string | null;
  supportEmail?: string | null;
  docsUrl?: string | null;
}

/** Call-to-action sentences built only from configured links. */
export function brandCta(links: BrandLinks) {
  return {
    booking: links.bookingUrl
      ? `You can book a time with our team at ${links.bookingUrl}.`
      : `Send us a direct message and we'll arrange a time to talk.`,
    support: links.supportEmail
      ? `Please email ${links.supportEmail} with your account details so we can look into this straight away.`
      : `Please send us a direct message with your account details so we can look into this straight away.`,
    docs: links.docsUrl
      ? `Our documentation at ${links.docsUrl} covers this in detail, or let us know if you'd like a walkthrough.`
      : `Let us know if you'd like a quick walkthrough and we'll set one up.`,
  };
}

/** Prompt fragment telling the model exactly which links it may use. */
export function allowedLinksPrompt(links: BrandLinks): string {
  const lines = [
    links.bookingUrl ? `- Booking / demo link: ${links.bookingUrl}` : null,
    links.supportEmail ? `- Support email: ${links.supportEmail}` : null,
    links.docsUrl ? `- Documentation: ${links.docsUrl}` : null,
  ].filter(Boolean);
  return lines.length
    ? `Approved links (the ONLY URLs or email addresses you may include):\n${lines.join('\n')}`
    : 'No links are approved: never include any URL or email address; invite the customer to send a direct message instead.';
}
