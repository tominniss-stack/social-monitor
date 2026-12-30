import { NextResponse } from 'next/server';
import { serve } from 'inngest/next';
import { inngest, getQueueMode } from '@/lib/inngest/client';
import { inngestFunctions } from '@/lib/inngest/functions';

export const dynamic = 'force-dynamic';
// Each Inngest step runs inside one invocation of this route (LLM triage + embedding).
export const maxDuration = 120;

/**
 * Inngest serve endpoint. Listed in PUBLIC_PATHS (bypasses Cloudflare Access);
 * requests are self-verified by the SDK using INNGEST_SIGNING_KEY (configured
 * on the client in `src/lib/inngest/client.ts`).
 *
 * In production without real Inngest keys the app runs in `direct` queue mode;
 * answer with an explicit 503 instead of the SDK's opaque 500 (M-5).
 */
const handlers = serve({
  client: inngest,
  functions: inngestFunctions,
});

async function notConfigured(): Promise<Response> {
  return NextResponse.json(
    {
      error: 'Inngest is not configured (INNGEST_EVENT_KEY / INNGEST_SIGNING_KEY). Webhooks are processed in direct mode.',
      queueMode: 'direct',
    },
    { status: 503 }
  );
}

type Handler = typeof handlers.GET;

export const GET: Handler = (...args) => (getQueueMode() === 'direct' ? notConfigured() : handlers.GET(...args));
export const POST: Handler = (...args) => (getQueueMode() === 'direct' ? notConfigured() : handlers.POST(...args));
export const PUT: Handler = (...args) => (getQueueMode() === 'direct' ? notConfigured() : handlers.PUT(...args));
