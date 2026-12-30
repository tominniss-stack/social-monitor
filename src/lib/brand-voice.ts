import crypto from 'crypto';
import type { BrandVoiceConfig, Workspace } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { DEFAULT_WORKSPACE_SLUG } from '@/lib/auth/workspace';

/** Legacy single-tenant row id; mapped to the default workspace by the seed. */
export const DEFAULT_BRAND_VOICE_ID = 'default';

/**
 * Starting brand voice for a workspace that has not saved one yet. Uses the
 * workspace's own name; contains no links, so drafts never point a real customer
 * at another company's URL (M-10).
 */
export function defaultBrandVoiceData(brandName: string) {
  return {
    brandName,
    toneGuidelines:
      'Professional yet conversational, authoritative, helpful, and empathetic. Always use UK English spelling.',
    prohibitedPhrases: [
      'guaranteed 10X ROI',
      'our competitors suck',
      'cheapest in the industry',
      'no refunds under any circumstance',
    ],
    signOffStyle: null as string | null,
    escalationRules:
      'Escalate immediately if user mentions legal proceedings, critical security vulnerabilities, GDPR data deletion demands, or billing disputes.',
    bookingUrl: null as string | null,
    supportEmail: null as string | null,
    docsUrl: null as string | null,
  };
}

export { brandCta, allowedLinksPrompt, type BrandLinks } from './brand-links';

type WorkspaceRef = Pick<Workspace, 'id' | 'slug'> & { name?: string };

/**
 * Resolves the BrandVoiceConfig for a workspace:
 *  - First looks up the row owned by `workspace.id`.
 *  - Only for the legacy `'default'` workspace, falls back to the pre-tenancy
 *    row `id: 'default'` — and only if it isn't owned by another workspace.
 * Never returns another workspace's BrandVoiceConfig.
 */
export async function findBrandVoiceForWorkspace(workspace: WorkspaceRef): Promise<BrandVoiceConfig | null> {
  const scoped = await prisma.brandVoiceConfig.findUnique({ where: { workspaceId: workspace.id } });
  if (scoped) return scoped;

  if (workspace.slug === DEFAULT_WORKSPACE_SLUG) {
    const legacy = await prisma.brandVoiceConfig.findUnique({ where: { id: DEFAULT_BRAND_VOICE_ID } });
    if (legacy && (legacy.workspaceId === null || legacy.workspaceId === workspace.id)) {
      return legacy;
    }
  }

  return null;
}

/**
 * Returns the workspace's BrandVoiceConfig, creating an isolated row if none
 * exists yet. Non-default workspaces always receive a fresh UUID id so they
 * never collide with or overwrite the legacy `'default'` row.
 */
export async function getOrCreateBrandVoiceForWorkspace(workspace: WorkspaceRef): Promise<BrandVoiceConfig> {
  const existing = await findBrandVoiceForWorkspace(workspace);
  if (existing) return existing;

  const id =
    workspace.slug === DEFAULT_WORKSPACE_SLUG ? DEFAULT_BRAND_VOICE_ID : crypto.randomUUID();

  return prisma.brandVoiceConfig.create({
    data: { id, workspaceId: workspace.id, ...defaultBrandVoiceData(workspace.name ?? 'Our team') },
  });
}
