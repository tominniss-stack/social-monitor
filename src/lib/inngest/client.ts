import { Inngest } from 'inngest';
import type { WebhookCommentEvent } from '@/lib/workers/comment-pipeline';

/** Event name → payload map for the durable queue. */
export type InngestEvents = {
  'comment/ingested': { data: WebhookCommentEvent };
};

export const COMMENT_INGESTED_EVENT = 'comment/ingested' as const;

const isRealKey = (v: string | undefined) => Boolean(v && v.trim() && v.trim() !== 'local');

/**
 * Returns true when no real Inngest event key is configured, i.e. local/demo
 * mode where the SDK will target the local dev server (`npx inngest-cli dev`)
 * if one is running, and otherwise fail fast so callers can fall back.
 */
export function isInngestLocalMode(): boolean {
  return !isRealKey(process.env.INNGEST_EVENT_KEY);
}

/**
 * How webhook events are processed (M-5):
 *  - `inngest`     production with real event + signing keys: durable, retried, deduplicated.
 *  - `inngest-dev` outside production: try the local dev server, fall back to direct.
 *  - `direct`      production without real keys: processed in the webhook request itself
 *                  (no retries). Reported by /api/health so it is never a silent state.
 */
export type QueueMode = 'inngest' | 'inngest-dev' | 'direct';

export function getQueueMode(): QueueMode {
  if (process.env.NODE_ENV !== 'production') return 'inngest-dev';
  return isRealKey(process.env.INNGEST_EVENT_KEY) && isRealKey(process.env.INNGEST_SIGNING_KEY) ? 'inngest' : 'direct';
}

let warnedDirect = false;
export function warnIfDirectMode(): void {
  if (warnedDirect || getQueueMode() !== 'direct') return;
  warnedDirect = true;
  console.warn(
    '[Queue] INNGEST_EVENT_KEY / INNGEST_SIGNING_KEY are not set to real values: webhook events are processed ' +
      'in-request with no retries. Configure Inngest Cloud for durable processing (see README).'
  );
}

export const inngest = new Inngest({
  id: 'social-monitor',
  eventKey: isRealKey(process.env.INNGEST_EVENT_KEY) ? process.env.INNGEST_EVENT_KEY : undefined,
  // Used by the /api/inngest serve endpoint to verify Inngest's request signatures.
  signingKey: isRealKey(process.env.INNGEST_SIGNING_KEY) ? process.env.INNGEST_SIGNING_KEY : undefined,
  // Outside production with no real key, talk to the local dev server rather
  // than Inngest Cloud. In production the SDK defaults to cloud mode.
  isDev: process.env.NODE_ENV !== 'production' && isInngestLocalMode() ? true : undefined,
});
