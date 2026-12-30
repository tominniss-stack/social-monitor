import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { metaGraph, MetaGraphError } from '@/lib/services/meta-graph';
import { metaErrorResponse } from '@/lib/services/meta-error-response';
import { internalError } from '@/lib/validation';
import { requireMembership, authErrorResponse, accountWorkspaceWhere } from '@/lib/auth/workspace';
import { writeAudit } from '@/lib/audit';

export const dynamic = 'force-dynamic';

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { user, workspace } = await requireMembership('MANAGER');
    const { id } = await params;

    const comment = await prisma.comment.findFirst({
      where: { id, post: { account: accountWorkspaceWhere(workspace) } },
      include: { post: { include: { account: true } } },
    });

    if (!comment) {
      return NextResponse.json({ error: 'Comment not found' }, { status: 404 });
    }

    // Call Meta to delete natively
    let alreadyGoneOnMeta = false;
    try {
      await metaGraph.deleteExternalComment(comment.externalCommentId, comment.post.account);
    } catch (err) {
      // L-6: "does not exist" may mean already deleted on Meta, or that the token lost access
      // (same error). Only trust it when the token can still read the account itself.
      if (err instanceof MetaGraphError && err.looksMissing) {
        const canary = await metaGraph.checkAccountReadable(comment.post.account);
        if (canary.ok) {
          alreadyGoneOnMeta = true;
        } else {
          return metaErrorResponse(err)!;
        }
      } else {
        const mapped = metaErrorResponse(err);
        if (mapped) return mapped;
        throw err;
      }
    }

    // Hard-delete from database (GDPR compliance)
    await prisma.comment.delete({
      where: { id },
    });

    await writeAudit({
      workspaceId: workspace.id,
      actorEmail: user.email,
      action: 'comment.delete',
      targetType: 'comment',
      targetId: id,
      metadata: { externalCommentId: comment.externalCommentId, platform: comment.post.account.platform, alreadyGoneOnMeta },
    });

    return NextResponse.json({ success: true, deletedId: id });
  } catch (err) {
    return authErrorResponse(err) ?? internalError('API Delete Comment Error', err);
  }
}
