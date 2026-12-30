import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { metaGraph, MetaRateLimitCooldownError } from '@/lib/services/meta-graph';
import { TriageStatus } from '@prisma/client';
import { parseBody, bulkCommentsSchema, internalError } from '@/lib/validation';
import { requireMembership, authErrorResponse, accountWorkspaceWhere } from '@/lib/auth/workspace';
import { checkRateLimit } from '@/lib/rate-limit';
import { writeAudit } from '@/lib/audit';

export const dynamic = 'force-dynamic';

/**
 * Bulk inbox actions (D-22). Status changes are a single `updateMany`; `hide`
 * calls Meta per comment (best-effort — one failure does not abort the batch)
 * and only flips `isHidden` for the comments Meta accepted.
 */
export async function POST(req: NextRequest) {
  try {
    const { user, workspace } = await requireMembership('MANAGER');
    const limited = await checkRateLimit({ bucket: 'comment.bulk', key: user.email, limit: 10, windowMs: 60_000 });
    if (limited) return limited;
    const parsed = await parseBody(req, bulkCommentsSchema);
    if (!parsed.ok) return parsed.response;
    const { ids, action } = parsed.data;

    // Only operate on comments inside the caller's workspace.
    const comments = await prisma.comment.findMany({
      where: {
        id: { in: ids },
        post: { account: accountWorkspaceWhere(workspace) },
      },
      include: { post: { include: { account: true } } },
    });
    const scopedIds = comments.map((c) => c.id);

    let affected = 0;
    const failed: string[] = [];

    if (scopedIds.length > 0) {
      if (action === 'mark_answered' || action === 'mark_ignored') {
        const status = action === 'mark_answered' ? TriageStatus.ANSWERED : TriageStatus.IGNORED;
        const now = new Date();

        // Ensure every target has a triage row so the updates reach all of them.
        const existing = await prisma.commentTriage.findMany({
          where: { commentId: { in: scopedIds } },
          select: { commentId: true, status: true, respondedAt: true },
        });
        const existingIds = new Set(existing.map((t) => t.commentId));
        const missing = scopedIds.filter((id) => !existingIds.has(id));
        if (missing.length > 0) {
          await prisma.commentTriage.createMany({
            data: missing.map((commentId) => ({ commentId })),
            skipDuplicates: true,
          });
        }
        const current = new Map<string, { status: TriageStatus; respondedAt: Date | null }>(
          existing.map((t) => [t.commentId, { status: t.status, respondedAt: t.respondedAt }])
        );
        for (const id of missing) current.set(id, { status: TriageStatus.UNREAD, respondedAt: null });

        // L-3: skip rows already in the target status, never reset an existing respondedAt
        // (TTFR), and log a TriageOverride per change like the single-comment route.
        const toChange = scopedIds.filter((id) => current.get(id)?.status !== status);
        if (toChange.length > 0) {
          const firstAnswers = toChange.filter((id) => !current.get(id)?.respondedAt);
          await prisma.$transaction([
            prisma.commentTriage.updateMany({ where: { commentId: { in: toChange } }, data: { status } }),
            ...(status === TriageStatus.ANSWERED && firstAnswers.length > 0
              ? [
                  prisma.commentTriage.updateMany({
                    where: { commentId: { in: firstAnswers } },
                    data: { respondedAt: now, respondedBy: user.email },
                  }),
                ]
              : []),
            prisma.triageOverride.createMany({
              data: toChange.map((commentId) => ({
                commentId,
                field: 'status',
                fromValue: current.get(commentId)?.status ?? TriageStatus.UNREAD,
                toValue: status,
                actorEmail: user.email,
              })),
            }),
          ]);
        }
        affected = toChange.length;
      } else if (action === 'hide') {
        const hiddenIds: string[] = [];
        for (const c of comments) {
          try {
            await metaGraph.setCommentVisibility(c.externalCommentId, c.post.account.platform, true, c.post.account);
            hiddenIds.push(c.id);
          } catch (err) {
            console.warn(`[Bulk] Failed to hide ${c.externalCommentId} on Meta:`, err);
            failed.push(c.id);
            // A rate-limit cooldown will fail every remaining call; stop instead of hammering Meta.
            if (err instanceof MetaRateLimitCooldownError) {
              for (const rest of comments.slice(comments.indexOf(c) + 1)) failed.push(rest.id);
              break;
            }
          }
        }
        if (hiddenIds.length > 0) {
          const result = await prisma.comment.updateMany({
            where: { id: { in: hiddenIds } },
            data: { isHidden: true },
          });
          affected = result.count;
        }
      }
    }

    await writeAudit({
      workspaceId: workspace.id,
      actorEmail: user.email,
      action: 'comment.bulk',
      targetType: 'comment',
      targetId: `${scopedIds.length} comment(s)`,
      metadata: { bulkAction: action, requested: ids.length, affected, failed, ids: scopedIds },
    });

    return NextResponse.json({
      success: true,
      action,
      requested: ids.length,
      affected,
      skipped: ids.length - scopedIds.length,
      failed,
    });
  } catch (err) {
    return authErrorResponse(err) ?? internalError('API Bulk Comments Error', err);
  }
}
