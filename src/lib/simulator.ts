/**
 * The webhook simulator is only reachable when explicitly enabled or outside production.
 */
export function isSimulatorEnabled(): boolean {
  return process.env.ENABLE_SIMULATOR === 'true' || process.env.NODE_ENV !== 'production';
}
