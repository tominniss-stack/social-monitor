/**
 * Runs once when the server starts. In production a broken auth configuration
 * stops the process here, with a clear message, instead of every request
 * failing with a 500 (and a container that looks "up").
 */
export async function register() {
  // NEXT_RUNTIME is inlined at build time, so this branch is dropped from the Edge bundle.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { runStartupChecks } = await import('./lib/startup-check');
    await runStartupChecks();
  }
}
