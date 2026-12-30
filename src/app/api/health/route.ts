import { NextResponse } from 'next/server';
import { internalError } from '@/lib/validation';
import { getWebhookHealth, getRateLimitBudgetUsedPercent } from '@/lib/metrics';
import { requireMembership, authErrorResponse } from '@/lib/auth/workspace';
import { getQueueMode } from '@/lib/inngest/client';
import { metaGraph } from '@/lib/services/meta-graph';
import { hasOpenAiKey } from '@/lib/ai/models';

export const dynamic = 'force-dynamic';

/**
 * Lightweight health snapshot for the Navbar pill and Inbox sidebar.
 * Auth-protected by middleware; any workspace member (VIEWER+) may read it.
 */
export async function GET() {
  try {
    const { workspace } = await requireMembership('VIEWER');
    const health = await getWebhookHealth(workspace);
    return NextResponse.json({
      success: true,
      ...health,
      rateLimitBudgetUsedPercent: getRateLimitBudgetUsedPercent(),
      // Integration modes, so a misconfiguration is visible rather than silent (M-5).
      queueMode: getQueueMode(),
      metaMode: metaGraph.isMockMode() ? 'demo' : 'live',
      aiMode: hasOpenAiKey() ? 'openai' : 'deterministic',
    });
  } catch (err) {
    return authErrorResponse(err) ?? internalError('API Health Error', err);
  }
}
