import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { parseBody, settingsSchema, internalError } from '@/lib/validation';
import {
  requireMembership,
  authErrorResponse,
  accountWorkspaceWhere,
  SAFE_ACCOUNT_SELECT,
  DEFAULT_WORKSPACE_SLUG,
  roleSatisfies,
} from '@/lib/auth/workspace';
import { writeAudit } from '@/lib/audit';
import { metaGraph } from '@/lib/services/meta-graph';
import { findBrandVoiceForWorkspace, defaultBrandVoiceData, DEFAULT_BRAND_VOICE_ID } from '@/lib/brand-voice';
import { isSimulatorEnabled } from '@/lib/simulator';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const { workspace, role } = await requireMembership('VIEWER');

    // Read-only (L-10): a GET never creates rows. Unsaved workspaces get unsaved defaults.
    const [savedBrandVoice, accounts, tokenStatus] = await Promise.all([
      findBrandVoiceForWorkspace(workspace),
      prisma.platformAccount.findMany({
        where: accountWorkspaceWhere(workspace),
        orderBy: { platform: 'asc' },
        // Never ship the (encrypted) token to the browser.
        select: SAFE_ACCOUNT_SELECT,
      }),
      metaGraph.checkTokenValidity(),
    ]);
    const brandVoice = savedBrandVoice ?? { ...defaultBrandVoiceData(workspace.name), isDefault: true };

    return NextResponse.json({
      success: true,
      workspace: { id: workspace.id, name: workspace.name, slug: workspace.slug, role },
      brandVoice,
      accounts,
      tokenStatus,
      metaConfig: {
        // Never a fabricated fallback (L-10): null means "not configured".
        appId: process.env.META_APP_ID && !process.env.META_APP_ID.startsWith('your_') ? process.env.META_APP_ID : null,
        apiVersion: metaGraph.getApiVersion(),
        mode: metaGraph.isMockMode() ? 'demo' : 'live',
        webhookVerifyToken: process.env.META_WEBHOOK_VERIFY_TOKEN ? '••••••••' : 'Not Configured',
        hasSystemToken: Boolean(process.env.META_SYSTEM_USER_ACCESS_TOKEN),
      },
      // Whether THIS caller can use the simulator (enabled here, and MANAGER+).
      simulatorEnabled: isSimulatorEnabled() && roleSatisfies(role, 'MANAGER'),
    });
  } catch (err) {
    return authErrorResponse(err) ?? internalError('API Settings GET Error', err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { user, workspace } = await requireMembership('ADMIN');
    const parsed = await parseBody(req, settingsSchema);
    if (!parsed.ok) return parsed.response;
    const { brandName, toneGuidelines, prohibitedPhrases, signOffStyle, escalationRules, bookingUrl, supportEmail, docsUrl } =
      parsed.data;

    const phrasesArray = (
      Array.isArray(prohibitedPhrases) ? prohibitedPhrases : prohibitedPhrases.split(',')
    )
      .map((p) => p.trim())
      .filter(Boolean)
      .slice(0, 50);

    const data = {
      brandName,
      toneGuidelines,
      prohibitedPhrases: phrasesArray,
      signOffStyle: signOffStyle?.trim() || null,
      escalationRules,
      bookingUrl: bookingUrl ?? null,
      supportEmail: supportEmail ?? null,
      docsUrl: docsUrl ?? null,
    };

    // Resolve strictly within this workspace (falling back to the legacy 'default' row
    // only for the default workspace, never touching another tenant's brand voice).
    const existing = await findBrandVoiceForWorkspace(workspace);
    const updated = existing
      ? await prisma.brandVoiceConfig.update({
          where: { id: existing.id },
          data: { ...data, workspaceId: existing.workspaceId ?? workspace.id },
        })
      : await prisma.brandVoiceConfig.create({
          data: {
            id: workspace.slug === DEFAULT_WORKSPACE_SLUG ? DEFAULT_BRAND_VOICE_ID : crypto.randomUUID(),
            workspaceId: workspace.id,
            ...data,
          },
        });

    await writeAudit({
      workspaceId: workspace.id,
      actorEmail: user.email,
      action: 'settings.update',
      targetType: 'brandVoice',
      targetId: updated.id,
      metadata: {
        brandName,
        prohibitedPhraseCount: phrasesArray.length,
        toneGuidelinesLength: toneGuidelines.length,
        escalationRulesLength: escalationRules.length,
        links: { booking: Boolean(bookingUrl), support: Boolean(supportEmail), docs: Boolean(docsUrl) },
      },
    });

    return NextResponse.json({ success: true, brandVoice: updated });
  } catch (err) {
    return authErrorResponse(err) ?? internalError('API Settings POST Error', err);
  }
}
