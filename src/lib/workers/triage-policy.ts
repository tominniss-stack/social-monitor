import { TriageStatus, PriorityLevel } from '@prisma/client';

/**
 * Pure decision rules for the comment pipeline. No Prisma client / Next.js
 * imports so `scripts/verify-logic.ts` can exercise them with ts-node.
 */

export interface TriageDecisionInput {
  requiresHumanReply: boolean;
  escalate: boolean;
  category: string;
  priority: string;
  draftReply: string | null;
}

/** Statuses that mean "a human still needs to look at this". */
export const OPEN_STATUSES: ReadonlySet<TriageStatus> = new Set([
  TriageStatus.UNREAD,
  TriageStatus.NEEDS_REPLY,
  TriageStatus.DRAFT_READY,
  TriageStatus.ESCALATED,
]);

/**
 * Maps a triage result to its initial queue status.
 *
 *  - `requiresHumanReply === false` → IGNORED (never auto-ANSWERED; nothing was answered).
 *  - escalation (model flag, or COMPLAINT_SUPPORT + P1_CRITICAL while the brand has
 *    escalation rules configured) → ESCALATED.
 *  - otherwise DRAFT_READY when a draft exists, NEEDS_REPLY when it does not.
 */
export function resolveInitialStatus(
  triage: Pick<TriageDecisionInput, 'requiresHumanReply' | 'escalate' | 'category' | 'priority' | 'draftReply'>,
  escalationRules: string | null | undefined
): TriageStatus {
  if (!triage.requiresHumanReply) {
    return TriageStatus.IGNORED;
  }

  const hasEscalationRules = Boolean(escalationRules && escalationRules.trim().length > 0);
  const criticalComplaint = triage.category === 'COMPLAINT_SUPPORT' && triage.priority === 'P1_CRITICAL';
  if (triage.escalate === true || (hasEscalationRules && criticalComplaint)) {
    return TriageStatus.ESCALATED;
  }

  return triage.draftReply ? TriageStatus.DRAFT_READY : TriageStatus.NEEDS_REPLY;
}

export interface ExistingTriageState {
  status: TriageStatus;
  priority: PriorityLevel;
  category: string;
  aiPriority: PriorityLevel | null;
  aiCategory: string | null;
  respondedAt: Date | null;
}

export interface HumanTouch {
  /** A person changed status (TriageOverride row) or the thread was answered. */
  statusTouched: boolean;
  /** A person changed priority / category (TriageOverride rows). */
  priorityTouched: boolean;
  categoryTouched: boolean;
}

export interface RetriagePlan {
  priority?: PriorityLevel;
  category?: string;
  status?: TriageStatus;
}

/**
 * Re-triage after an `edited` event (H-1). AI-owned fields are refreshed by the
 * caller; this decides which human-facing fields may change:
 *  - priority / category only if no person has overridden them;
 *  - status only if no person has touched it and the thread was never answered.
 */
export function planRetriage(
  existing: ExistingTriageState,
  touch: HumanTouch,
  fresh: { priority: PriorityLevel; category: string; status: TriageStatus }
): RetriagePlan {
  const plan: RetriagePlan = {};
  const priorityOverridden = touch.priorityTouched || (existing.aiPriority !== null && existing.priority !== existing.aiPriority);
  const categoryOverridden = touch.categoryTouched || (existing.aiCategory !== null && existing.category !== existing.aiCategory);
  if (!priorityOverridden) plan.priority = fresh.priority;
  if (!categoryOverridden) plan.category = fresh.category;
  if (!touch.statusTouched && !existing.respondedAt) plan.status = fresh.status;
  return plan;
}

const PRIORITY_RANK: Record<PriorityLevel, number> = {
  P1_CRITICAL: 0,
  P2_HIGH: 1,
  P3_STANDARD: 2,
  P4_LOW: 3,
};

export function higherPriority(a: PriorityLevel, b: PriorityLevel): PriorityLevel {
  return PRIORITY_RANK[a] <= PRIORITY_RANK[b] ? a : b;
}

/**
 * A customer follow-up inside an existing thread (H-3). The inbox lists
 * top-level comments only, so an open follow-up must reopen its parent or it
 * is never seen. Returns the parent's new status, or null to leave it alone.
 */
export function parentStatusAfterFollowUp(parentStatus: TriageStatus, childStatus: TriageStatus): TriageStatus | null {
  if (!OPEN_STATUSES.has(childStatus) || childStatus === TriageStatus.UNREAD) return null;
  if (parentStatus === childStatus) return null;
  // An escalated follow-up always escalates the thread; otherwise only reopen closed threads.
  if (childStatus === TriageStatus.ESCALATED) return TriageStatus.ESCALATED;
  if (OPEN_STATUSES.has(parentStatus)) return null;
  return childStatus;
}

/**
 * A brand reply arriving through the webhook (native app, or Meta echoing a reply
 * we published ourselves). Only stamp the parent when it is not already answered,
 * so in-app attribution and the original respondedAt (TTFR) are preserved (M-1).
 */
export function shouldMarkParentAnswered(parentStatus: TriageStatus | null | undefined): boolean {
  return parentStatus !== TriageStatus.ANSWERED;
}
