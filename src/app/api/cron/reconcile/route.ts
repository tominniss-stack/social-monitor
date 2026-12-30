import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { metaGraph } from '@/lib/services/meta-graph';
import { Platform } from '@prisma/client';
import { readReconcileLimits, tripsCircuitBreaker, isPastGrace } from '@/lib/reconcile-policy';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const LOOKBACK_DAYS = 30;
const BATCH_SIZE = 50;
/** Hard cap per invocation (checks are batched 50 per Graph call, so this is ≤40 HTTP calls). */
const MAX_CHECKS_PER_RUN = 2000;

/**
 * Constant-time bearer check against CRON_SECRET. Rejects when the secret is
 * unset, the header is missing, or lengths differ (timingSafeEqual requires
 * equal-length buffers; a length mismatch is a definite mismatch anyway).
 */
function isAuthorised(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret === 'your_cron_secret') return false;

  const header = req.headers.get('authorization') || '';
  const prefix = 'Bearer ';
  if (!header.startsWith(prefix)) return false;

  const presented = Buffer.from(header.slice(prefix.length), 'utf8');
  const expected = Buffer.from(secret, 'utf8');
  if (presented.length !== expected.length) return false;

  return crypto.timingSafeEqual(presented, expected);
}

interface AccountSummary {
  platform: Platform;
  externalAccountId: string;
  checked: number;
  /** Newly seen missing this run (grace period started). */
  marked: number;
  /** Missing past the grace period → hard-deleted. */
  deleted: number;
  /** Previously marked missing, now visible again → marker cleared. */
  restored: number;
  unknown: number;
  /** Set when the account was skipped (canary failed) or the circuit breaker tripped. */
  skippedReason?: string;
}

interface ReconcileSummary {
  checked: number;
  marked: number;
  deleted: number;
  restored: number;
  clustersScrubbed: number;
  errors: number;
  mockMode: boolean;
  accounts: AccountSummary[];
}

type CommentRef = { id: string; externalCommentId: string; missingSinceAt: Date | null };

/**
 * Reconciliation: Instagram never emits comment-deletion webhooks, so comments
 * removed natively would persist here forever (GDPR gap, FUNC-6). Each run asks
 * Meta whether recent non-brand comments still exist, then scrubs hard-deleted
 * IDs out of ContentCluster.sampleCommentIds. Runs for Facebook too as a safety
 * net for missed `remove` events.
 *
 * Safety (B-2): Meta answers "deleted" and "this token cannot see it" with the
 * same error, so a lost permission used to wipe every comment in the window.
 * Deletion now requires, per account:
 *   1. the canary (reading the account itself with the same per-account token) to succeed;
 *   2. the circuit breaker not to trip (too many "missing" answers in one run = outage);
 *   3. the comment to have been missing for RECONCILE_DELETE_GRACE_MINUTES already.
 */
async function reconcile(): Promise<ReconcileSummary> {
  const limits = readReconcileLimits();
  const now = new Date();
  const since = new Date(now.getTime() - LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
  const mockMode = metaGraph.isMockMode();

  const accounts = await prisma.platformAccount.findMany({
    where: { isActive: true, platform: { in: [Platform.INSTAGRAM, Platform.FACEBOOK] } },
  });
  // Instagram first (the platform with no deletion webhooks), then the rest.
  accounts.sort((a, b) => {
    if (a.platform === b.platform) return 0;
    if (a.platform === Platform.INSTAGRAM) return -1;
    if (b.platform === Platform.INSTAGRAM) return 1;
    return 0;
  });

  const summary: ReconcileSummary = {
    checked: 0,
    marked: 0,
    deleted: 0,
    restored: 0,
    clustersScrubbed: 0,
    errors: 0,
    mockMode,
    accounts: [],
  };
  const deletedInternalIds: string[] = [];
  const deletedExternalIds: string[] = [];

  for (const account of accounts) {
    const perAccount: AccountSummary = {
      platform: account.platform,
      externalAccountId: account.externalAccountId,
      checked: 0,
      marked: 0,
      deleted: 0,
      restored: 0,
      unknown: 0,
    };
    summary.accounts.push(perAccount);

    if (summary.checked >= MAX_CHECKS_PER_RUN) {
      perAccount.skippedReason = 'run check budget exhausted';
      continue;
    }

    // 1. Canary: if the token cannot read the account itself, nothing it says about comments is trustworthy.
    const canary = await metaGraph.checkAccountReadable(account);
    if (!canary.ok) {
      perAccount.skippedReason = `canary failed: ${canary.reason ?? 'unknown'}`;
      summary.errors += 1;
      console.error(
        `[Reconcile] Skipping ${account.platform} ${account.externalAccountId}: token cannot read the account (${canary.reason}). Nothing deleted.`
      );
      continue;
    }

    // 2. Collect candidates: everything already marked missing (even if now outside the
    //    look-back window, so a mark can always be resolved), then recent comments.
    const candidates: CommentRef[] = await prisma.comment.findMany({
      where: { isFromBrand: false, missingSinceAt: { not: null }, post: { accountId: account.id } },
      select: { id: true, externalCommentId: true, missingSinceAt: true },
    });
    const seen = new Set(candidates.map((c) => c.id));
    let cursor: string | undefined;
    const accountBudget = Math.max(0, MAX_CHECKS_PER_RUN - summary.checked);
    while (candidates.length < accountBudget) {
      const batch: CommentRef[] = await prisma.comment.findMany({
        where: { isFromBrand: false, publishedAt: { gte: since }, post: { accountId: account.id } },
        orderBy: { id: 'asc' },
        take: BATCH_SIZE,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
        select: { id: true, externalCommentId: true, missingSinceAt: true },
      });
      if (batch.length === 0) break;
      cursor = batch[batch.length - 1].id;
      for (const c of batch) if (!seen.has(c.id)) candidates.push(c);
    }
    const toCheck = candidates.slice(0, accountBudget);
    if (toCheck.length === 0) {
      await prisma.platformAccount.update({ where: { id: account.id }, data: { lastSyncedAt: now } });
      continue;
    }

    // 3. Batch existence check with the account's own token.
    const existence = await metaGraph.checkCommentsExist(
      toCheck.map((c) => c.externalCommentId),
      account
    );
    perAccount.checked = toCheck.length;
    summary.checked += toCheck.length;

    const missing: CommentRef[] = [];
    const restored: CommentRef[] = [];
    for (const c of toCheck) {
      const r = existence.get(c.externalCommentId) ?? 'unknown';
      if (r === 'missing') missing.push(c);
      else if (r === 'exists' && c.missingSinceAt) restored.push(c);
      else if (r === 'unknown') perAccount.unknown += 1;
    }
    summary.errors += perAccount.unknown;

    if (restored.length > 0) {
      await prisma.comment.updateMany({
        where: { id: { in: restored.map((c) => c.id) } },
        data: { missingSinceAt: null },
      });
      perAccount.restored = restored.length;
      summary.restored += restored.length;
    }

    // 4. Circuit breaker: a large share of "missing" answers looks like a token/permission outage.
    if (tripsCircuitBreaker(toCheck.length, missing.length, limits)) {
      perAccount.skippedReason = `circuit breaker: ${missing.length}/${toCheck.length} reported missing`;
      console.error(
        `[Reconcile] Circuit breaker tripped for ${account.platform} ${account.externalAccountId}: ` +
          `${missing.length}/${toCheck.length} comments reported missing (limit ${Math.round(limits.maxMissingRatio * 100)}%). ` +
          'Nothing marked or deleted; check the account token and permissions.'
      );
      continue;
    }

    // 5. Grace period: first sighting only marks; a later run past the grace window deletes.
    const toMark = missing.filter((c) => !c.missingSinceAt);
    const toDelete = missing.filter((c) => isPastGrace(c.missingSinceAt, now, limits));

    if (toMark.length > 0) {
      await prisma.comment.updateMany({
        where: { id: { in: toMark.map((c) => c.id) }, missingSinceAt: null },
        data: { missingSinceAt: now },
      });
      perAccount.marked = toMark.length;
      summary.marked += toMark.length;
    }

    for (const comment of toDelete) {
      try {
        // Cascade removes triage and replies (GDPR hard delete).
        await prisma.comment.delete({ where: { id: comment.id } });
        perAccount.deleted += 1;
        summary.deleted += 1;
        deletedInternalIds.push(comment.id);
        deletedExternalIds.push(comment.externalCommentId);
        console.log(
          `[Reconcile - GDPR] Hard-deleted ${account.platform} comment ${comment.externalCommentId} (missing on Meta since ${comment.missingSinceAt?.toISOString()}).`
        );
      } catch (err) {
        summary.errors += 1;
        console.error(`[Reconcile] Failed to delete ${comment.externalCommentId}:`, err);
      }
    }

    await prisma.platformAccount.update({ where: { id: account.id }, data: { lastSyncedAt: now } });
  }

  // Scrub deleted IDs from cluster evidence. sampleCommentIds may hold internal
  // UUIDs or external IDs depending on how the cluster was generated, so both are removed.
  if (deletedInternalIds.length > 0) {
    const removed = new Set([...deletedInternalIds, ...deletedExternalIds]);
    const clusters = await prisma.contentCluster.findMany({
      where: { sampleCommentIds: { hasSome: Array.from(removed) } },
      select: { id: true, sampleCommentIds: true },
    });
    for (const cluster of clusters) {
      const next = cluster.sampleCommentIds.filter((id) => !removed.has(id));
      await prisma.contentCluster.update({ where: { id: cluster.id }, data: { sampleCommentIds: next } });
      summary.clustersScrubbed += 1;
    }
  }

  return summary;
}

async function handle(req: NextRequest): Promise<NextResponse> {
  if (!isAuthorised(req)) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }

  const startedAt = Date.now();
  try {
    const summary = await reconcile();
    console.log(
      `[Reconcile] Done in ${Date.now() - startedAt}ms — checked=${summary.checked} marked=${summary.marked} deleted=${summary.deleted} restored=${summary.restored} clustersScrubbed=${summary.clustersScrubbed} errors=${summary.errors}${summary.mockMode ? ' (mock mode)' : ''}`
    );
    return NextResponse.json({
      checked: summary.checked,
      marked: summary.marked,
      deleted: summary.deleted,
      restored: summary.restored,
      clustersScrubbed: summary.clustersScrubbed,
      errors: summary.errors,
      mockMode: summary.mockMode,
      accounts: summary.accounts,
      durationMs: Date.now() - startedAt,
    });
  } catch (err) {
    console.error('[Reconcile] Run failed:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  return handle(req);
}

export async function POST(req: NextRequest) {
  return handle(req);
}
