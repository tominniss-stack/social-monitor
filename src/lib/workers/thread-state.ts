import { TriageStatus } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { OPEN_STATUSES } from './triage-policy';

const OPEN = Array.from(OPEN_STATUSES);

/**
 * Marks a thread answered after a brand reply.
 *
 *  - `mode: 'in_app'`: a person replied from this app. The target is marked ANSWERED
 *    and attributed to them; the first respondedAt is kept (TTFR = first response).
 *  - `mode: 'native_echo'`: Meta delivered a brand reply (native app, or the echo of an
 *    in-app reply). Only targets that are not already ANSWERED change (M-1), so in-app
 *    attribution survives the echo.
 *
 * Open customer follow-ups under each thread root are closed too, so nothing stays
 * "needs reply" invisibly after the brand has answered the thread.
 */
export async function markThreadAnswered(opts: {
  commentIds: string[];
  threadRootId: string | null;
  respondedBy: string;
  mode: 'in_app' | 'native_echo';
  draft?: string;
}): Promise<void> {
  const now = new Date();
  const ids = Array.from(new Set(opts.commentIds.filter(Boolean)));
  if (ids.length === 0 && !opts.threadRootId) return;

  const triages = await prisma.commentTriage.findMany({
    where: { commentId: { in: ids } },
    select: { commentId: true, status: true, respondedAt: true },
  });
  const withTriage = new Set(triages.map((t) => t.commentId));

  for (const t of triages) {
    if (opts.mode === 'native_echo' && t.status === TriageStatus.ANSWERED) continue;
    await prisma.commentTriage.update({
      where: { commentId: t.commentId },
      data: {
        status: TriageStatus.ANSWERED,
        respondedAt: t.respondedAt ?? now,
        respondedBy: opts.respondedBy,
        ...(opts.draft !== undefined ? { aiDraftReply: opts.draft } : {}),
      },
    });
  }

  // In-app replies to a comment that was never triaged still record the answer.
  if (opts.mode === 'in_app') {
    for (const id of ids) {
      if (withTriage.has(id)) continue;
      await prisma.commentTriage.upsert({
        where: { commentId: id },
        create: {
          commentId: id,
          status: TriageStatus.ANSWERED,
          respondedAt: now,
          respondedBy: opts.respondedBy,
          ...(opts.draft !== undefined ? { aiDraftReply: opts.draft } : {}),
        },
        update: {},
      });
    }
  }

  if (opts.threadRootId) {
    await prisma.commentTriage.updateMany({
      where: {
        status: { in: OPEN },
        comment: { parentCommentId: opts.threadRootId, isFromBrand: false },
      },
      data: { status: TriageStatus.ANSWERED, respondedAt: now, respondedBy: opts.respondedBy },
    });
  }
}
