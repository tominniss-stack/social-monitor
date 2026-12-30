import { Prisma, type Workspace } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { getRateLimitStatus } from '@/lib/services/meta-graph';
import { accountWorkspaceSql, DEFAULT_WORKSPACE_SLUG } from '@/lib/auth/workspace';

export type WebhookStatus = 'HEALTHY' | 'IDLE' | 'NO_TRAFFIC';

export interface WebhookHealth {
  webhookStatus: WebhookStatus;
  lastWebhookAt: string | null;
}

const HEALTHY_WINDOW_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * HEALTHY = heartbeat in the last 60 min; IDLE = rows exist but none recent; NO_TRAFFIC = none.
 * Scoped to deliveries that touched the workspace's accounts (L-12). The default
 * workspace also sees legacy / unattributed heartbeats (empty `workspaceIds`).
 */
export async function getWebhookHealth(workspace: Workspace, now = new Date()): Promise<WebhookHealth> {
  const latest = await prisma.webhookEventLog.findFirst({
    where:
      workspace.slug === DEFAULT_WORKSPACE_SLUG
        ? { OR: [{ workspaceIds: { has: workspace.id } }, { workspaceIds: { isEmpty: true } }] }
        : { workspaceIds: { has: workspace.id } },
    orderBy: { receivedAt: 'desc' },
    select: { receivedAt: true },
  });
  if (!latest) return { webhookStatus: 'NO_TRAFFIC', lastWebhookAt: null };
  const recent = now.getTime() - latest.receivedAt.getTime() <= HEALTHY_WINDOW_MS;
  return { webhookStatus: recent ? 'HEALTHY' : 'IDLE', lastWebhookAt: latest.receivedAt.toISOString() };
}

/** Highest utilisation across `x-app-usage` and BUC percentages; 0 when never populated. */
export function getRateLimitBudgetUsedPercent(): number {
  const s = getRateLimitStatus();
  if (!s.updatedAt) return 0;
  return Math.max(s.callCountPercent, s.totalTimePercent, s.totalCpuTimePercent, s.businessUseCasePercent);
}

/** Median of a numeric array; null when empty. */
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const toNumberOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined) return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * Median ingestion latency (seconds) = createdAt − publishedAt over non-brand
 * comments in the last 7 days for `workspace`, clamped ≥ 0. Null when no data.
 * Computed in SQL (L-1) rather than by loading every row.
 */
export async function getMedianIngestionLatencySeconds(
  workspace: Workspace,
  now = new Date()
): Promise<number | null> {
  const since = new Date(now.getTime() - 7 * DAY_MS);
  const rows = await prisma.$queryRaw<Array<{ median: unknown }>>(Prisma.sql`
    SELECT percentile_cont(0.5) WITHIN GROUP (
             ORDER BY GREATEST(0, EXTRACT(EPOCH FROM (c."createdAt" - c."publishedAt")))
           ) AS median
    FROM "Comment" c
    JOIN "Post" p ON p.id = c."postId"
    JOIN "PlatformAccount" a ON a.id = p."accountId"
    WHERE c."isFromBrand" = false
      AND c."createdAt" >= ${since}
      AND ${accountWorkspaceSql(workspace)}
  `);
  const m = toNumberOrNull(rows[0]?.median);
  return m === null ? null : Math.round(m * 10) / 10;
}

/**
 * Median time-to-first-response (minutes) per priority over answered,
 * non-brand comments in the workspace. Keys are PriorityLevel values.
 */
export async function getMedianTtfrMinutesByPriority(
  workspace: Workspace
): Promise<Record<string, { median: number | null; sampleSize: number }>> {
  const rows = await prisma.$queryRaw<Array<{ priority: string; median: unknown; n: bigint | number }>>(Prisma.sql`
    SELECT t.priority::text AS priority,
           percentile_cont(0.5) WITHIN GROUP (
             ORDER BY GREATEST(0, EXTRACT(EPOCH FROM (t."respondedAt" - c."publishedAt")) / 60)
           ) AS median,
           COUNT(*) AS n
    FROM "CommentTriage" t
    JOIN "Comment" c ON c.id = t."commentId"
    JOIN "Post" p ON p.id = c."postId"
    JOIN "PlatformAccount" a ON a.id = p."accountId"
    WHERE c."isFromBrand" = false
      AND t."respondedAt" IS NOT NULL
      AND ${accountWorkspaceSql(workspace)}
    GROUP BY t.priority
  `);
  const out: Record<string, { median: number | null; sampleSize: number }> = {};
  for (const r of rows) out[r.priority] = { median: toNumberOrNull(r.median), sampleSize: Number(r.n) };
  return out;
}

/**
 * Override rate (%) over the last 30 days (scoped to `workspace`) =
 *   distinct workspace comments with a priority/category TriageOverride
 *   ÷ workspace comments whose triage carries an AI-assigned priority (aiPriority not null)
 * Rounded to 1 dp; 0 when the denominator is 0.
 */
export async function getAiOverrideRatePercent(workspace: Workspace, now = new Date()): Promise<number> {
  const since = new Date(now.getTime() - 30 * DAY_MS);
  const rows = await prisma.$queryRaw<Array<{ overridden: bigint | number; ai_triaged: bigint | number }>>(Prisma.sql`
    SELECT
      COUNT(DISTINCT o."commentId") FILTER (WHERE o."commentId" IS NOT NULL) AS overridden,
      COUNT(DISTINCT t."commentId") FILTER (WHERE t."aiPriority" IS NOT NULL AND c."publishedAt" >= ${since}) AS ai_triaged
    FROM "CommentTriage" t
    JOIN "Comment" c ON c.id = t."commentId"
    JOIN "Post" p ON p.id = c."postId"
    JOIN "PlatformAccount" a ON a.id = p."accountId"
    LEFT JOIN "TriageOverride" o
      ON o."commentId" = c.id
     AND o.field IN ('priority', 'category')
     AND o."createdAt" >= ${since}
    WHERE c."isFromBrand" = false
      AND ${accountWorkspaceSql(workspace)}
  `);
  const overridden = Number(rows[0]?.overridden ?? 0);
  const aiTriaged = Number(rows[0]?.ai_triaged ?? 0);
  if (aiTriaged === 0 || overridden === 0) return 0;
  return Math.round((overridden / aiTriaged) * 1000) / 10;
}
