import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { metaGraph } from '@/lib/services/meta-graph';
import { metaErrorResponse } from '@/lib/services/meta-error-response';
import { parseBody, replySchema, internalError } from '@/lib/validation';
import { requireMembership, authErrorResponse, accountWorkspaceWhere } from '@/lib/auth/workspace';
import { writeAudit } from '@/lib/audit';
import { markThreadAnswered } from '@/lib/workers/thread-state';

export const dynamic = 'force-dynamic';

/** An identical reply to the same comment inside this window is treated as a retry, not a new reply (M-2). */
const DUPLICATE_WINDOW_MS = 10 * 60 * 1000;

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { user, workspace } = await requireMembership('MANAGER');
    const { id } = await params;
    const parsed = await parseBody(req, replySchema);
    if (!parsed.ok) return parsed.response;
    const { message } = parsed.data; // already trimmed and length-checked

    const comment = await prisma.comment.findFirst({
      where: { id, post: { account: accountWorkspaceWhere(workspace) } },
      include: {
        post: {
          include: { account: true },
        },
      },
    });

    if (!comment) {
      return NextResponse.json({ error: 'Comment not found' }, { status: 404 });
    }

    // Idempotency (M-2): a double-click, or a retry after a timeout whose reply did go
    // out, must not post a second public reply.
    const recentDuplicate = await prisma.comment.findFirst({
      where: {
        parentCommentId: comment.id,
        isFromBrand: true,
        body: message,
        createdAt: { gte: new Date(Date.now() - DUPLICATE_WINDOW_MS) },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (recentDuplicate) {
      const triage = await prisma.commentTriage.findUnique({ where: { commentId: comment.id } });
      return NextResponse.json({ success: true, duplicate: true, reply: recentDuplicate, triage });
    }

    // Publish reply to Meta Graph API (or mock in demo)
    let externalReplyId: string;
    try {
      ({ externalReplyId } = await metaGraph.publishReply(
        comment.externalCommentId,
        comment.post.account.platform,
        message,
        comment.post.account
      ));
    } catch (err) {
      const mapped = metaErrorResponse(err);
      if (mapped) return mapped;
      throw err;
    }

    // Upsert, not create: Meta's webhook echo of this reply may already have stored it.
    const brandReply = await prisma.comment.upsert({
      where: { externalCommentId: externalReplyId },
      create: {
        postId: comment.postId,
        parentCommentId: comment.id,
        externalCommentId: externalReplyId,
        authorName: comment.post.account.name,
        authorUsername: comment.post.account.handle,
        authorExternalId: comment.post.account.externalAccountId,
        body: message,
        isFromBrand: true,
        publishedAt: new Date(),
      },
      update: { body: message },
    });

    // The reply is live from here on; local bookkeeping must not turn it into an error.
    let triage = null;
    try {
      await markThreadAnswered({
        commentIds: [comment.id, comment.parentCommentId].filter((v): v is string => Boolean(v)),
        threadRootId: comment.parentCommentId ?? comment.id,
        respondedBy: user.email,
        mode: 'in_app',
        draft: message,
      });
      triage = await prisma.commentTriage.findUnique({ where: { commentId: comment.id } });
    } catch (bookkeepingErr) {
      console.error('[Reply] Reply published but triage update failed:', bookkeepingErr);
    }

    await writeAudit({
      workspaceId: workspace.id,
      actorEmail: user.email,
      action: 'comment.reply',
      targetType: 'comment',
      targetId: comment.id,
      metadata: { externalCommentId: comment.externalCommentId, messageLength: message.length, externalReplyId },
    });

    return NextResponse.json({
      success: true,
      reply: brandReply,
      triage,
    });
  } catch (err) {
    return authErrorResponse(err) ?? internalError('API Reply Error', err);
  }
}
