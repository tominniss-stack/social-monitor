import { prisma } from '@/lib/prisma';
import { metaGraph } from '@/lib/services/meta-graph';
import { triageComment } from '@/lib/ai/triage-agent';
import { updateCommentEmbedding } from '@/lib/ai/clustering-agent';
import { findBrandVoiceForWorkspace, DEFAULT_BRAND_VOICE_ID, defaultBrandVoiceData } from '@/lib/brand-voice';
import { Platform, TriageStatus, PriorityLevel, CommentCategory, Sentiment, type PlatformAccount, type Workspace } from '@prisma/client';
import {
  resolveInitialStatus,
  planRetriage,
  parentStatusAfterFollowUp,
  higherPriority,
} from './triage-policy';
import { markThreadAnswered } from './thread-state';

export { resolveInitialStatus } from './triage-policy';

export interface WebhookCommentEvent {
  platform: Platform;
  accountId: string; // Meta Page ID or IG Business Account ID
  externalPostId: string;
  externalCommentId: string;
  parentCommentId?: string; // external ID of parent if it's a reply
  authorName: string;
  authorUsername?: string;
  authorExternalId: string;
  /** Empty when the event carries no text (e.g. hide/unhide); never written over a stored body. */
  body: string;
  verb: 'add' | 'edited' | 'remove' | 'hide' | 'unhide';
  publishedAt?: Date;
  isPaidAd?: boolean;
}

type AccountWithWorkspace = PlatformAccount & { workspace: Workspace | null };

const HIGH_SIGNAL_CATEGORIES = new Set(['LEAD_ENQUIRY', 'PRODUCT_QUESTION', 'COMPLAINT_SUPPORT']);
const THREAD_CONTEXT_REPLIES = 5;

export async function processCommentEvent(event: WebhookCommentEvent) {
  console.log(`[Worker] Processing comment event: ${event.verb} on ${event.externalCommentId} (${event.platform})`);

  // 1. Handle Deletions (GDPR Compliance: immediately hard-delete from DB)
  // Verify the owning PlatformAccount matches the event before deleting.
  if (event.verb === 'remove') {
    const existing = await prisma.comment.findUnique({
      where: { externalCommentId: event.externalCommentId },
      include: {
        post: {
          select: { account: { select: { platform: true, externalAccountId: true } } },
        },
      },
    });
    if (existing) {
      if (
        existing.post.account.platform !== event.platform ||
        existing.post.account.externalAccountId !== event.accountId
      ) {
        console.warn(
          `[Worker - GDPR] Refusing remove for ${event.externalCommentId}: account mismatch (${event.platform}:${event.accountId}).`
        );
        return { status: 'account_mismatch' as const };
      }
      // Prisma cascade deletes will also delete the associated CommentTriage
      await prisma.comment.delete({
        where: { id: existing.id },
      });
      console.log(`[Worker - GDPR] Successfully hard-deleted comment ${event.externalCommentId}`);
    }
    return { status: 'deleted' as const };
  }

  // 2. Resolve the Platform Account by exact (platform, externalAccountId) match.
  // Unknown accounts are rejected — never fall back to another account or create one,
  // otherwise one client's comments could be attached to another client's Page.
  const account = await prisma.platformAccount.findFirst({
    where: {
      platform: event.platform,
      externalAccountId: event.accountId,
    },
    include: { workspace: true },
  });

  if (!account) {
    console.warn(
      `[Worker] Ignoring event ${event.externalCommentId}: no ${event.platform} account registered for externalAccountId=${event.accountId}`
    );
    return { status: 'unknown_account' as const };
  }

  const hasText = event.body.trim().length > 0;
  const existing = await prisma.comment.findUnique({
    where: { externalCommentId: event.externalCommentId },
    include: { triage: true, post: { select: { accountId: true } } },
  });

  if (existing && existing.post.accountId !== account.id) {
    console.warn(`[Worker] Refusing ${event.verb} for ${event.externalCommentId}: stored under a different account.`);
    return { status: 'account_mismatch' as const };
  }

  // 3. Visibility-only events (H-2): never re-triage, never blank the stored body.
  if (existing && (event.verb === 'hide' || event.verb === 'unhide')) {
    await prisma.comment.update({
      where: { id: existing.id },
      data: {
        isHidden: event.verb === 'hide',
        ...(hasText && !existing.isFromBrand ? { body: event.body } : {}),
      },
    });
    return { status: 'visibility_synced' as const, commentId: existing.id };
  }

  // 4. Redelivery (H-1): Meta delivers at least once. An `add` for a comment we have
  //    already triaged is a duplicate; only a real text change on `edited` re-triages.
  if (existing && (existing.triage || existing.isFromBrand)) {
    const bodyChanged = hasText && event.body !== existing.body;
    if (event.verb !== 'edited' || !bodyChanged) {
      return { status: 'duplicate' as const, commentId: existing.id };
    }
  }

  // 5. Ensure Parent Post Exists in Database (per-account token, M-4)
  let post = await prisma.post.findUnique({
    where: { externalPostId: event.externalPostId },
  });

  if (!post) {
    const postDetails = await metaGraph.fetchPostDetails(event.externalPostId, event.platform, account);
    post = await prisma.post.upsert({
      where: { externalPostId: event.externalPostId },
      create: {
        accountId: account.id,
        externalPostId: event.externalPostId,
        caption: postDetails.caption,
        permalink: postDetails.permalink,
        mediaType: postDetails.mediaType,
        mediaUrl: postDetails.mediaUrl,
        isPaidAd: event.isPaidAd ?? postDetails.isPaidAd,
        effectiveStoryId: postDetails.effectiveStoryId,
        publishedAt: postDetails.publishedAt,
      },
      update: {},
    });
  }

  if (post.accountId !== account.id) {
    // Post ids are globally unique on Meta, so this only happens with bad or simulated input;
    // never attach a comment to another account's (possibly another tenant's) post.
    console.warn(`[Worker] Refusing ${event.externalCommentId}: post ${event.externalPostId} belongs to a different account.`);
    return { status: 'account_mismatch' as const };
  }

  // Parent comment (if this is a reply) and the thread root the inbox lists.
  let parent: { id: string; parentCommentId: string | null } | null = null;
  if (event.parentCommentId) {
    parent = await prisma.comment.findUnique({
      where: { externalCommentId: event.parentCommentId },
      select: { id: true, parentCommentId: true },
    });
  }
  const internalParentCommentId = parent?.id ?? null;
  const threadRootId = parent ? parent.parentCommentId ?? parent.id : null;

  // 6. Brand Self-Reply (Native App Sync, or Meta echoing a reply we published) — external account ID match ONLY.
  if (event.authorExternalId === account.externalAccountId) {
    return syncBrandReply(event, account, post.id, internalParentCommentId, threadRootId, hasText);
  }

  // 7. Upsert Customer Comment (body only when the event carries text)
  const comment = existing
    ? await prisma.comment.update({
        where: { id: existing.id },
        data: { ...(hasText ? { body: event.body } : {}) },
      })
    : await prisma.comment.upsert({
        where: { externalCommentId: event.externalCommentId },
        create: {
          postId: post.id,
          parentCommentId: internalParentCommentId,
          externalCommentId: event.externalCommentId,
          authorName: event.authorName,
          authorUsername: event.authorUsername,
          authorExternalId: event.authorExternalId,
          body: event.body,
          isFromBrand: false,
          isHidden: event.verb === 'hide',
          publishedAt: event.publishedAt || new Date(),
        },
        update: {},
      });

  if (!comment.body.trim()) {
    // e.g. a hide event for a comment we never saw: store it, but there is nothing to classify.
    return { status: 'stored_without_text' as const, commentId: comment.id };
  }

  // 8. Brand voice scoped to the account's workspace
  const brandVoice = await resolveBrandVoice(account);

  // 9. Thread context (L-4): the latest replies in the thread, oldest first, excluding this comment.
  const threadHistory: Array<{ author: string; body: string; isFromBrand: boolean }> = [];
  if (threadRootId) {
    const root = await prisma.comment.findUnique({
      where: { id: threadRootId },
      select: {
        authorName: true,
        body: true,
        isFromBrand: true,
        replies: {
          where: { id: { not: comment.id } },
          orderBy: { publishedAt: 'desc' },
          take: THREAD_CONTEXT_REPLIES,
          select: { authorName: true, body: true, isFromBrand: true },
        },
      },
    });
    if (root) {
      threadHistory.push({ author: root.authorName, body: root.body, isFromBrand: root.isFromBrand });
      for (const r of [...root.replies].reverse()) {
        threadHistory.push({ author: r.authorName, body: r.body, isFromBrand: r.isFromBrand });
      }
    }
  }

  // 10. LLM Classification & Reply Drafting
  const triageResult = await triageComment({
    postCaption: post.caption || '',
    commentBody: comment.body,
    authorName: comment.authorName,
    isPaidAd: post.isPaidAd,
    brandVoice,
    threadHistory,
  });

  const freshStatus = resolveInitialStatus(triageResult, brandVoice.escalationRules);
  const aiFields = {
    aiPriority: triageResult.priority as PriorityLevel,
    aiCategory: triageResult.category as CommentCategory,
    sentiment: triageResult.sentiment as Sentiment,
    requiresHumanReply: triageResult.requiresHumanReply,
    aiReasoning: triageResult.reasoning,
    topicTags: triageResult.extractedTopicTags,
    aiDraftReply: triageResult.draftReply,
  };

  let triageRecord;
  const existingTriage = existing?.triage ?? null;
  if (!existingTriage) {
    // `aiPriority`/`aiCategory` preserve the model's original call so human overrides
    // can be measured (override-rate KPI, C-15).
    triageRecord = await prisma.commentTriage.upsert({
      where: { commentId: comment.id },
      create: {
        commentId: comment.id,
        status: freshStatus,
        priority: triageResult.priority as PriorityLevel,
        category: triageResult.category as CommentCategory,
        ...aiFields,
      },
      update: {},
    });
  } else {
    // Edited comment: refresh AI fields, but keep anything a person has decided (H-1).
    const overrides = await prisma.triageOverride.findMany({
      where: { commentId: comment.id },
      select: { field: true },
    });
    const touched = new Set(overrides.map((o) => o.field));
    const plan = planRetriage(
      existingTriage,
      {
        statusTouched: touched.has('status'),
        priorityTouched: touched.has('priority'),
        categoryTouched: touched.has('category'),
      },
      { priority: triageResult.priority as PriorityLevel, category: triageResult.category, status: freshStatus }
    );
    triageRecord = await prisma.commentTriage.update({
      where: { commentId: comment.id },
      data: {
        ...aiFields,
        ...(plan.priority ? { priority: plan.priority } : {}),
        ...(plan.category ? { category: plan.category as CommentCategory } : {}),
        ...(plan.status ? { status: plan.status } : {}),
      },
    });
  }

  // 11. Follow-up in a thread (H-3): the inbox lists thread roots only, so reopen the root.
  if (!existingTriage && threadRootId) {
    await reopenThreadForFollowUp(threadRootId, triageRecord.status, triageRecord.priority);
  }

  // 12. Vector Embedding for High-Signal Inquiries
  if (HIGH_SIGNAL_CATEGORIES.has(triageResult.category)) {
    await updateCommentEmbedding(comment.id, post.caption || '', comment.body);
  }

  return { status: existingTriage ? ('retriaged' as const) : ('classified' as const), commentId: comment.id, triage: triageRecord };
}

async function resolveBrandVoice(account: AccountWithWorkspace) {
  const found = account.workspace
    ? await findBrandVoiceForWorkspace(account.workspace)
    : await prisma.brandVoiceConfig.findUnique({ where: { id: DEFAULT_BRAND_VOICE_ID } });
  return found ?? defaultBrandVoiceData(account.workspace?.name ?? account.name);
}

async function syncBrandReply(
  event: WebhookCommentEvent,
  account: AccountWithWorkspace,
  postId: string,
  internalParentCommentId: string | null,
  threadRootId: string | null,
  hasText: boolean
) {
  const brandComment = await prisma.comment.upsert({
    where: { externalCommentId: event.externalCommentId },
    create: {
      postId,
      parentCommentId: internalParentCommentId,
      externalCommentId: event.externalCommentId,
      authorName: account.name,
      authorUsername: account.handle,
      authorExternalId: account.externalAccountId,
      body: event.body,
      isFromBrand: true,
      publishedAt: event.publishedAt || new Date(),
    },
    update: { ...(hasText ? { body: event.body } : {}) },
  });

  // Mark the thread answered — unless it already is (M-1: an echo of an in-app reply
  // must not overwrite who replied or the original respondedAt used for TTFR).
  if (internalParentCommentId) {
    await markThreadAnswered({
      commentIds: [internalParentCommentId, threadRootId].filter((v): v is string => Boolean(v)),
      threadRootId,
      respondedBy: 'Native App (Meta)',
      mode: 'native_echo',
    });
  }

  return { status: 'brand_reply_synced' as const, commentId: brandComment.id };
}

async function reopenThreadForFollowUp(rootId: string, childStatus: TriageStatus, childPriority: PriorityLevel) {
  const root = await prisma.commentTriage.findUnique({
    where: { commentId: rootId },
    select: { status: true, priority: true },
  });
  if (!root) return;
  const nextStatus = parentStatusAfterFollowUp(root.status, childStatus);
  if (!nextStatus) return;
  await prisma.commentTriage.update({
    where: { commentId: rootId },
    data: { status: nextStatus, priority: higherPriority(root.priority, childPriority) },
  });
  console.log(`[Worker] Follow-up reopened thread ${rootId}: ${root.status} → ${nextStatus}.`);
}
