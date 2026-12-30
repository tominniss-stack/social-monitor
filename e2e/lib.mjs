// Shared helpers for the end-to-end suites (see e2e/run.sh).
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

/** Scratch directory shared with mock-server.cjs: request log, JWT key, TLS cert. */
export const WORK = process.env.E2E_WORK_DIR || path.join(os.tmpdir(), 'comment-desk-e2e');

/**
 * Runs one SQL statement and returns rows as `a|b` lines. Uses `psql` against
 * DATABASE_URL, or `docker exec <E2E_PG_CONTAINER> psql` when psql isn't installed.
 */
export function sql(q) {
  const url = new URL(process.env.DATABASE_URL);
  const db = url.pathname.slice(1);
  const container = process.env.E2E_PG_CONTAINER;
  const out = container
    ? execFileSync('docker', ['exec', container, 'psql', '-U', decodeURIComponent(url.username), '-d', db, '-At', '-F', '|', '-c', q])
    : execFileSync('psql', [`postgresql://${url.username}:${url.password}@${url.host}/${db}`, '-At', '-F', '|', '-c', q]);
  return out.toString().trim();
}
