/**
 * Pure safety rules for the reconcile job (B-2). Kept free of Prisma / Next.js
 * runtime imports so `scripts/verify-logic.ts` can test them.
 *
 * Meta answers "this object does not exist" and "your token cannot see this
 * object" with the SAME error (code 100, subcode 33). Treating that as proof of
 * deletion wiped every comment in the window when a token lost a permission, so
 * deletion now needs three independent signals:
 *   1. the account canary (reading the Page / IG account with the same token) succeeds;
 *   2. only a small share of the account's comments come back missing in this run;
 *   3. the comment is still missing after a grace period on a later run.
 */

export type ExistenceResult = 'exists' | 'missing' | 'unknown';

export interface GraphErrorLike {
  status?: number;
  code?: number;
  subcode?: number;
  type?: string;
}

/** Classifies a Graph lookup error. Anything that could be a token/permission problem is `unknown`. */
export function classifyLookupError(err: GraphErrorLike): ExistenceResult {
  // 190 invalid/expired token, 10 / 200-299 permission errors, 4/17/32/613 rate limits → never "missing".
  if (err.code === 190 || err.code === 10 || (typeof err.code === 'number' && err.code >= 200 && err.code < 300)) {
    return 'unknown';
  }
  if (err.status === 404) return 'missing';
  if (err.code === 100 && (err.subcode === 33 || err.subcode === undefined)) return 'missing';
  return 'unknown';
}

export interface ReconcileLimits {
  /** Max share of checked comments that may be missing before the run refuses to delete (0–1). */
  maxMissingRatio: number;
  /** Below this many missing comments the ratio check is not applied (small accounts). */
  minMissingForRatio: number;
  /** Minutes a comment must stay missing before it is hard-deleted. */
  graceMinutes: number;
}

export function readReconcileLimits(env: Record<string, string | undefined> = process.env): ReconcileLimits {
  const num = (v: string | undefined, d: number, lo: number, hi: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= lo && n <= hi ? n : d;
  };
  return {
    maxMissingRatio: num(env.RECONCILE_MAX_MISSING_RATIO, 0.2, 0, 1),
    minMissingForRatio: num(env.RECONCILE_MIN_MISSING_FOR_RATIO, 5, 0, 10_000),
    graceMinutes: num(env.RECONCILE_DELETE_GRACE_MINUTES, 24 * 60, 0, 7 * 24 * 60),
  };
}

/** Circuit breaker: true when this many "missing" answers look like a token / permission outage. */
export function tripsCircuitBreaker(checked: number, missing: number, limits: ReconcileLimits): boolean {
  if (checked === 0 || missing === 0) return false;
  if (missing < limits.minMissingForRatio) return false;
  return missing / checked > limits.maxMissingRatio;
}

/** Grace period: hard-delete only if the comment was already seen missing at least `graceMinutes` ago. */
export function isPastGrace(missingSinceAt: Date | null, now: Date, limits: ReconcileLimits): boolean {
  if (!missingSinceAt) return false;
  return now.getTime() - missingSinceAt.getTime() >= limits.graceMinutes * 60_000;
}
