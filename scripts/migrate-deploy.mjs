#!/usr/bin/env node
/**
 * Applies pending Prisma migrations (`prisma migrate deploy`).
 *
 * Uses DIRECT_URL when set, otherwise DATABASE_URL. Migrations need a direct
 * (non-pooled) connection: behind a transaction pooler such as Supabase's
 * port-6543 Supavisor, point DATABASE_URL at the pooler for the app and
 * DIRECT_URL at the direct / session connection for migrations.
 */
import { spawnSync } from 'node:child_process';

const url = process.env.DIRECT_URL?.trim() || process.env.DATABASE_URL?.trim();
if (!url) {
  console.error('[migrate] Set DATABASE_URL (and DIRECT_URL when DATABASE_URL points at a pooler).');
  process.exit(1);
}

const result = spawnSync('npx', ['prisma', 'migrate', 'deploy'], {
  stdio: 'inherit',
  env: { ...process.env, DATABASE_URL: url },
  shell: process.platform === 'win32',
});
process.exit(result.status ?? 1);
