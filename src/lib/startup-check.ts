/**
 * Production configuration checks run from `src/instrumentation.ts` at boot.
 * Errors stop the server; warnings are logged once.
 */
export async function checkProductionConfig(env: NodeJS.ProcessEnv = process.env): Promise<{ errors: string[]; warnings: string[] }> {
  const errors: string[] = [];
  const warnings: string[] = [];

  // Importing the auth module validates AUTH_PROVIDER, the Cloudflare settings and
  // AUTH_INTERNAL_SECRET; it throws with a descriptive message when they are wrong.
  try {
    const auth = await import('./auth');
    auth.getAuthProvider();
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  }

  if (!env.DATABASE_URL) errors.push('DATABASE_URL is not set.');

  const placeholder = (v: string | undefined) => !v || /^your_|^change_?me|^\.\.\.$/i.test(v.trim());
  if (placeholder(env.META_APP_SECRET)) warnings.push('META_APP_SECRET is not set: every Meta webhook will be rejected (401).');
  if (placeholder(env.META_WEBHOOK_VERIFY_TOKEN)) warnings.push('META_WEBHOOK_VERIFY_TOKEN is not set: the Meta webhook handshake will fail.');
  if (placeholder(env.CRON_SECRET)) warnings.push('CRON_SECRET is not set: /api/cron/reconcile will refuse every call, so deleted Instagram comments are never removed.');

  const { getQueueMode } = await import('./inngest/client');
  if (getQueueMode() === 'direct') {
    warnings.push('Inngest keys are not set: webhooks are processed in-process with no retries (queueMode "direct").');
  }
  return { errors, warnings };
}

/** Logs warnings, and exits the process on errors, in production at runtime only. */
export async function runStartupChecks(): Promise<void> {
  if (process.env.NODE_ENV !== 'production' || process.env.NEXT_PHASE === 'phase-production-build') return;
  const { errors, warnings } = await checkProductionConfig();
  for (const w of warnings) console.warn(`[startup] ${w}`);
  if (errors.length > 0) {
    for (const e of errors) console.error(`[startup] FATAL: ${e}`);
    console.error('[startup] Refusing to start. Fix the configuration above and restart.');
    process.exit(1);
  }
}
