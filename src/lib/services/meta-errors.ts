// Graph API error types. Kept free of `@/` imports so plain scripts (verify-logic) can load them.
import { classifyLookupError } from '../reconcile-policy';

/** Above this share of Meta's rate-limit budget, Graph calls pause (see meta-graph.ts). */
export const COOLDOWN_THRESHOLD_PERCENT = 90;

/** Graph API error envelope: `{ error: { message, type, code, error_subcode, fbtrace_id } }`. */
export class MetaGraphError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: number,
    public readonly type?: string,
    public readonly subcode?: number
  ) {
    super(message);
    this.name = 'MetaGraphError';
  }

  /** True when Meta says the object is gone (or invisible to this token: same error, see reconcile-policy). */
  get looksMissing(): boolean {
    return classifyLookupError(this) === 'missing';
  }
}

export class MetaRateLimitCooldownError extends Error {
  constructor(public readonly cooldownUntil: number) {
    super(
      `Meta Graph API calls paused until ${new Date(cooldownUntil).toISOString()} (rate-limit budget ≥ ${COOLDOWN_THRESHOLD_PERCENT}%).`
    );
    this.name = 'MetaRateLimitCooldownError';
  }
}

/**
 * True when a Graph call failed without a clear answer: a timeout, a dropped
 * connection, or a 5xx. For a write, the change may or may not have happened.
 */
export function isAmbiguousNetworkError(err: unknown): boolean {
  if (err instanceof MetaGraphError) return err.status >= 500;
  if (err instanceof MetaRateLimitCooldownError) return false;
  if (!(err instanceof Error)) return false;
  return err.name === 'TimeoutError' || err.name === 'AbortError' || err instanceof TypeError;
}
