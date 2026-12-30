import { NextResponse } from 'next/server';
import { generateContentClusters } from '@/lib/ai/clustering-agent';
import { internalError } from '@/lib/validation';
import { requireMembership, authErrorResponse } from '@/lib/auth/workspace';
import { checkRateLimit } from '@/lib/rate-limit';
import { writeAudit } from '@/lib/audit';

export const dynamic = 'force-dynamic';

export async function POST() {
  try {
    const { user, workspace } = await requireMembership('MANAGER');
    const limited = await checkRateLimit({
      bucket: 'insights.generate',
      key: user.email,
      limit: 5,
      windowMs: 10 * 60_000,
    });
    if (limited) return limited;

    const clusters = await generateContentClusters(workspace);

    await writeAudit({
      workspaceId: workspace.id,
      actorEmail: user.email,
      action: 'insights.generate',
      targetType: 'contentCluster',
      targetId: workspace.id,
      metadata: { clusterCount: clusters.length },
    });

    return NextResponse.json({ success: true, count: clusters.length, clusters });
  } catch (err) {
    return authErrorResponse(err) ?? internalError('API Insights Generate Error', err);
  }
}
