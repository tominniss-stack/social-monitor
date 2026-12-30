import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { processCommentEvent } from '@/lib/workers/comment-pipeline';
import { Platform } from '@prisma/client';
import { parseBody, simulateSchema, internalError } from '@/lib/validation';
import { requireMembership, authErrorResponse, accountWorkspaceWhere } from '@/lib/auth/workspace';
import { checkRateLimit } from '@/lib/rate-limit';
import { writeAudit } from '@/lib/audit';
import { isSimulatorEnabled } from '@/lib/simulator';

export const dynamic = 'force-dynamic';

/*
 * Simulator is only reachable when explicitly enabled or outside production
 * (isSimulatorEnabled). It calls processCommentEvent() directly (never the signed
 * webhook route), and destructive scenarios are restricted to records it created
 * itself (sim_* IDs).
 */

/**
 * Simulated events always target an account in the CALLER's workspace (M-7) and a
 * post id derived from that account, so a simulation can never write into another
 * tenant's accounts or posts. The pipeline rejects unknown accounts, so a workspace
 * needs at least one Instagram / Facebook account (the seed creates demo ones).
 */
async function simAccount(workspace: Parameters<typeof accountWorkspaceWhere>[0], preferred: Platform) {
  const accounts = await prisma.platformAccount.findMany({
    where: { ...accountWorkspaceWhere(workspace), isActive: true, platform: { in: [Platform.INSTAGRAM, Platform.FACEBOOK] } },
    orderBy: { createdAt: 'asc' },
    select: { platform: true, externalAccountId: true },
  });
  return accounts.find((a) => a.platform === preferred) ?? accounts[0] ?? null;
}

const simPostId = (externalAccountId: string, kind: 'ad' | 'organic') => `sim_post_${externalAccountId}_${kind === 'ad' ? 'ad' : 'organic'}`;

const noAccount = () =>
  NextResponse.json(
    { error: 'This workspace has no active Facebook or Instagram account to simulate against. Add one in Settings or run the seed.' },
    { status: 400 }
  );

export async function POST(req: NextRequest) {
  if (!isSimulatorEnabled()) {
    return NextResponse.json({ error: 'Simulator is disabled' }, { status: 403 });
  }

  try {
    const { user, workspace } = await requireMembership('MANAGER');
    const limited = await checkRateLimit({ bucket: 'webhooks.simulate', key: user.email, limit: 20, windowMs: 60_000 });
    if (limited) return limited;
    const parsed = await parseBody(req, simulateSchema);
    if (!parsed.ok) return parsed.response;
    const { scenario, customComment } = parsed.data;

    const timestamp = Date.now();

    await writeAudit({
      workspaceId: workspace.id,
      actorEmail: user.email,
      action: 'simulator.run',
      targetType: 'simulator',
      targetId: scenario,
      metadata: { scenario, hasCustomComment: Boolean(customComment) },
    });

    // 1. Paid Ad Pricing Lead (Instagram)
    if (scenario === 'paid_ad_lead') {
      const acct = await simAccount(workspace, Platform.INSTAGRAM);
      if (!acct) return noAccount();
      const result = await processCommentEvent({
        platform: acct.platform,
        accountId: acct.externalAccountId,
        externalPostId: simPostId(acct.externalAccountId, 'ad'),
        externalCommentId: `sim_ig_lead_${timestamp}`,
        authorName: 'Leah Murphy',
        authorUsername: 'leahmurphy.york',
        authorExternalId: `user_sim_${timestamp}`,
        body:
          customComment ||
          "We're opening a café in York in March. How much is wholesale, and could you quote for about 8kg a week?",
        verb: 'add',
        isPaidAd: true,
        publishedAt: new Date(),
      });
      return NextResponse.json({ success: true, scenario, result });
    }

    // 2. Product Feature Question (Facebook Organic)
    if (scenario === 'product_question') {
      const acct = await simAccount(workspace, Platform.FACEBOOK);
      if (!acct) return noAccount();
      const result = await processCommentEvent({
        platform: acct.platform,
        accountId: acct.externalAccountId,
        externalPostId: simPostId(acct.externalAccountId, 'organic'),
        externalCommentId: `sim_fb_question_${timestamp}`,
        authorName: 'Graham Whitfield',
        authorExternalId: `user_fb_${timestamp}`,
        body:
          customComment ||
          'Is the house blend all right in an espresso machine, or is it really a filter coffee?',
        verb: 'add',
        isPaidAd: false,
        publishedAt: new Date(),
      });
      return NextResponse.json({ success: true, scenario, result });
    }

    // 3. Customer Support Complaint (Instagram)
    if (scenario === 'support_complaint') {
      const acct = await simAccount(workspace, Platform.INSTAGRAM);
      if (!acct) return noAccount();
      const result = await processCommentEvent({
        platform: acct.platform,
        accountId: acct.externalAccountId,
        externalPostId: simPostId(acct.externalAccountId, 'organic'),
        externalCommentId: `sim_ig_complaint_${timestamp}`,
        authorName: 'Aisha Rahman',
        authorUsername: 'aisha.rahman',
        authorExternalId: `user_ig_${timestamp}`,
        body:
          customComment ||
          "Ordered on the 2nd and still nothing. The tracking hasn't moved in a week and it's a birthday present, so it's urgent now. Really disappointed.",
        verb: 'add',
        isPaidAd: false,
        publishedAt: new Date(),
      });
      return NextResponse.json({ success: true, scenario, result });
    }

    // 4. Native App Brand Reply Sync (Mobile Instagram reply)
    if (scenario === 'native_reply_sync') {
      // Only ever target comments the simulator created itself.
      const targetComment = await prisma.comment.findFirst({
        where: {
          isFromBrand: false,
          externalCommentId: { startsWith: 'sim_' },
          post: { account: accountWorkspaceWhere(workspace) },
          triage: {
            status: { in: ['NEEDS_REPLY', 'DRAFT_READY', 'UNREAD'] },
          },
        },
        orderBy: { publishedAt: 'desc' },
        include: { post: { include: { account: true } } },
      });

      if (!targetComment) {
        return NextResponse.json(
          { success: false, message: 'No open simulated customer comments found to attach native reply.' },
          { status: 400 }
        );
      }

      // Reply from the account that owns the target post so the brand-ID match
      // succeeds on either platform, and use the post's EXTERNAL id so the
      // pipeline resolves the existing Post instead of creating a phantom one.
      const targetAccount = targetComment.post.account;

      const result = await processCommentEvent({
        platform: targetAccount.platform,
        accountId: targetAccount.externalAccountId,
        externalPostId: targetComment.post.externalPostId,
        externalCommentId: `sim_reply_brand_${timestamp}`,
        parentCommentId: targetComment.externalCommentId,
        authorName: targetAccount.name,
        authorExternalId: targetAccount.externalAccountId,
        body: "Thanks for letting us know. We've sent you a DM so we can sort it out.",
        verb: 'add',
        publishedAt: new Date(),
      });

      return NextResponse.json({
        success: true,
        scenario,
        targetCommentExternalId: targetComment.externalCommentId,
        result,
      });
    }

    // 5. GDPR Comment Deletion (verb: "remove")
    if (scenario === 'gdpr_deletion') {
      // Only ever delete comments the simulator created itself.
      const commentToDelete = await prisma.comment.findFirst({
        where: {
          isFromBrand: false,
          externalCommentId: { startsWith: 'sim_' },
          post: { account: accountWorkspaceWhere(workspace) },
        },
        orderBy: { publishedAt: 'desc' },
        include: { post: { include: { account: true } } },
      });

      if (!commentToDelete) {
        return NextResponse.json(
          { success: false, message: 'No simulated comments available to delete.' },
          { status: 400 }
        );
      }

      const result = await processCommentEvent({
        platform: commentToDelete.post.account.platform,
        accountId: commentToDelete.post.account.externalAccountId,
        externalPostId: commentToDelete.post.externalPostId,
        externalCommentId: commentToDelete.externalCommentId,
        authorName: commentToDelete.authorName,
        authorExternalId: commentToDelete.authorExternalId || '',
        body: '',
        verb: 'remove',
      });

      return NextResponse.json({
        success: true,
        scenario,
        deletedCommentExternalId: commentToDelete.externalCommentId,
        authorName: commentToDelete.authorName,
        result,
      });
    }

    return NextResponse.json({ error: 'Unknown scenario' }, { status: 400 });
  } catch (err) {
    return authErrorResponse(err) ?? internalError('Simulator Error', err);
  }
}
