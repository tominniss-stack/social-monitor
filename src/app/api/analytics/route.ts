import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { OPEN_STATUSES } from '@/lib/workers/triage-policy';
import { internalError } from '@/lib/validation';
import { PriorityLevel, CommentCategory, Sentiment, TriageStatus } from '@prisma/client';
import {
  getAiOverrideRatePercent,
  getMedianIngestionLatencySeconds,
  getMedianTtfrMinutesByPriority,
  getRateLimitBudgetUsedPercent,
  getWebhookHealth,
} from '@/lib/metrics';
import { requireMembership, authErrorResponse, accountWorkspaceWhere } from '@/lib/auth/workspace';

export const dynamic = 'force-dynamic';

/** Statuses that still need a person; same list as the inbox "Needs Attention" queue. */
const NEEDS_ATTENTION: TriageStatus[] = [...OPEN_STATUSES];

/**
 * Every figure here is computed from stored data or live module state.
 * Metrics with no underlying data are returned as `null` (never a baseline).
 * Aggregation happens in Postgres (L-1); no comment rows are loaded into memory.
 */
export async function GET() {
  try {
    const { workspace } = await requireMembership('VIEWER');
    const now = new Date();
    const commentWhere = { isFromBrand: false, post: { account: accountWorkspaceWhere(workspace) } };

    const [totalComments, byStatus, byCategory, bySentiment, ttfr, ingestionLatencySeconds, aiOverrideRatePercent, webhookHealth] =
      await Promise.all([
        prisma.comment.count({ where: commentWhere }),
        prisma.commentTriage.groupBy({ by: ['status'], where: { comment: commentWhere }, _count: { _all: true } }),
        prisma.commentTriage.groupBy({ by: ['category'], where: { comment: commentWhere }, _count: { _all: true } }),
        prisma.commentTriage.groupBy({ by: ['sentiment'], where: { comment: commentWhere }, _count: { _all: true } }),
        getMedianTtfrMinutesByPriority(workspace),
        getMedianIngestionLatencySeconds(workspace, now),
        getAiOverrideRatePercent(workspace, now),
        getWebhookHealth(workspace, now),
      ]);

    const statusCount = (s: TriageStatus) => byStatus.find((r) => r.status === s)?._count._all ?? 0;
    const answeredCount = statusCount(TriageStatus.ANSWERED);
    const needsAttentionCount = NEEDS_ATTENTION.reduce((sum, s) => sum + statusCount(s), 0);

    const categoryBreakdown: Record<CommentCategory, number> = {
      LEAD_ENQUIRY: 0,
      PRODUCT_QUESTION: 0,
      COMPLAINT_SUPPORT: 0,
      PRAISE: 0,
      GENERAL_CHAT: 0,
      SPAM_TROLL: 0,
    };
    for (const r of byCategory) categoryBreakdown[r.category] = r._count._all;

    const sentimentBreakdown: Record<Sentiment, number> = { POSITIVE: 0, NEUTRAL: 0, NEGATIVE: 0 };
    for (const r of bySentiment) sentimentBreakdown[r.sentiment] = r._count._all;

    const roundMinutes = (v: number | null | undefined) => (v === null || v === undefined ? null : Math.round(v));
    const p1 = ttfr[PriorityLevel.P1_CRITICAL];
    const p2 = ttfr[PriorityLevel.P2_HIGH];

    return NextResponse.json({
      success: true,
      stats: {
        totalComments,
        answeredCount,
        needsAttentionCount,
        responseRatePercent: totalComments > 0 ? Math.round((answeredCount / totalComments) * 100) : 0,
        medianP1TtfrMinutes: roundMinutes(p1?.median),
        medianP2TtfrMinutes: roundMinutes(p2?.median),
        p1SampleSize: p1?.sampleSize ?? 0,
        p2SampleSize: p2?.sampleSize ?? 0,
        ingestionLatencySeconds,
        aiOverrideRatePercent,
        webhookStatus: webhookHealth.webhookStatus,
        lastWebhookAt: webhookHealth.lastWebhookAt,
        rateLimitBudgetUsedPercent: getRateLimitBudgetUsedPercent(),
        categoryBreakdown,
        sentimentBreakdown,
      },
    });
  } catch (err) {
    return authErrorResponse(err) ?? internalError('API Analytics Error', err);
  }
}
