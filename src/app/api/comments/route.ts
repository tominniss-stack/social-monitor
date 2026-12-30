import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { internalError } from '@/lib/validation';
import { Platform, TriageStatus, CommentCategory, Prisma } from '@prisma/client';
import { requireMembership, authErrorResponse, accountWorkspaceWhere, SAFE_ACCOUNT_SELECT } from '@/lib/auth/workspace';
import { OPEN_STATUSES } from '@/lib/workers/triage-policy';

export const dynamic = 'force-dynamic';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

function parseLimit(raw: string | null): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_LIMIT;
  return Math.min(Math.floor(n), MAX_LIMIT);
}

/**
 * Inbox feed (D-22): workspace-scoped, cursor-paginated, DB-side ordering.
 *
 * `?cursor=<commentId>&limit=<1..100>` — returns `nextCursor` (null when exhausted).
 * NEEDS_ATTENTION orders by triage priority first. Prisma sorts enums in schema
 * declaration order and `PriorityLevel` is declared P1_CRITICAL → P4_LOW, so
 * `asc` yields P1 first. All other queues are newest-first.
 */
export async function GET(req: NextRequest) {
  try {
    const { workspace } = await requireMembership('VIEWER');

    const searchParams = req.nextUrl.searchParams;
    const platform = searchParams.get('platform'); // ALL, FACEBOOK, INSTAGRAM
    const postType = searchParams.get('postType'); // ALL, ORGANIC, PAID
    const queue = searchParams.get('queue') || 'NEEDS_ATTENTION';
    const search = searchParams.get('search')?.trim();
    const cursor = searchParams.get('cursor')?.trim() || null;
    const limit = parseLimit(searchParams.get('limit'));

    // Base filter: top-level comments belonging to this workspace's accounts.
    const accountWhere: Prisma.PlatformAccountWhereInput = { ...accountWorkspaceWhere(workspace) };

    // Platform filter (validated against Prisma Platform enum)
    if (platform && platform !== 'ALL') {
      if (!(Object.values(Platform) as string[]).includes(platform)) {
        return NextResponse.json({ error: 'Invalid platform filter' }, { status: 400 });
      }
      accountWhere.platform = platform as Platform;
    }

    const postWhere: Prisma.PostWhereInput = { account: accountWhere };

    // Post Type filter (Organic vs Paid Dark Ads)
    if (postType === 'ORGANIC') {
      postWhere.isPaidAd = false;
    } else if (postType === 'PAID') {
      postWhere.isPaidAd = true;
    }

    const where: Prisma.CommentWhereInput = {
      parentCommentId: null, // top-level threads
      post: postWhere,
      // Meta reported it missing; it is deleted after the reconcile grace period unless it reappears.
      missingSinceAt: null,
    };

    // Queue filter
    switch (queue) {
      case 'NEEDS_ATTENTION':
        // Every open status, ESCALATED included (it sorts first by priority). Matches
        // analytics.needsAttentionCount and the statuses a follow-up can reopen a thread to.
        where.triage = { status: { in: [...OPEN_STATUSES] } };
        where.isHidden = false;
        break;
      case 'HIGH_INTENT':
        where.triage = {
          category: { in: [CommentCategory.LEAD_ENQUIRY, CommentCategory.PRODUCT_QUESTION] },
        };
        break;
      case 'COMPLAINTS':
        where.OR = [
          { triage: { category: CommentCategory.COMPLAINT_SUPPORT } },
          { triage: { status: TriageStatus.ESCALATED } },
        ];
        break;
      case 'ANSWERED':
        where.triage = {
          status: TriageStatus.ANSWERED,
        };
        break;
      case 'SPAM':
        where.OR = [
          { triage: { category: CommentCategory.SPAM_TROLL } },
          { triage: { status: TriageStatus.IGNORED } },
          { isHidden: true },
        ];
        break;
      default:
        break;
    }

    // Search filter across author name, username, body, or post caption
    if (search) {
      where.AND = [
        {
          OR: [
            { body: { contains: search, mode: 'insensitive' } },
            { authorName: { contains: search, mode: 'insensitive' } },
            { authorUsername: { contains: search, mode: 'insensitive' } },
            { post: { caption: { contains: search, mode: 'insensitive' } } },
          ],
        },
      ];
    }

    const orderBy: Prisma.CommentOrderByWithRelationInput[] =
      queue === 'NEEDS_ATTENTION'
        ? [{ triage: { priority: 'asc' } }, { publishedAt: 'desc' }, { id: 'asc' }]
        : [{ publishedAt: 'desc' }, { id: 'asc' }];

    // Fetch one extra row to know whether another page exists.
    const rows = await prisma.comment.findMany({
      where,
      include: {
        post: {
          include: {
            account: { select: SAFE_ACCOUNT_SELECT },
          },
        },
        triage: true,
        replies: {
          orderBy: { publishedAt: 'asc' },
        },
      },
      orderBy,
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });

    const hasMore = rows.length > limit;
    const comments = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore && comments.length > 0 ? comments[comments.length - 1].id : null;

    return NextResponse.json({ success: true, count: comments.length, nextCursor, comments });
  } catch (err) {
    return authErrorResponse(err) ?? internalError('API Comments GET Error', err);
  }
}
