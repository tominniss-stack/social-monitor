import crypto from 'crypto';
import { prisma } from '@/lib/prisma';

export type LockResult<T> = { acquired: true; value: T } | { acquired: false };

/**
 * Runs `fn` only if no other request, on any instance, holds the claim `key`.
 * A caller that finds it taken gets `{ acquired: false }` at once.
 *
 * The claim is one row in "SendLock", taken with a single atomic upsert and removed
 * when `fn` finishes. No transaction stays open, so it works with
 * `connection_limit=1` and through transaction poolers. A claim left behind by a
 * crashed process expires after `ttlMs` (times use the database clock).
 */
export async function withSendLock<T>(key: string, fn: () => Promise<T>, ttlMs = 120_000): Promise<LockResult<T>> {
  const owner = crypto.randomUUID();
  const ttl = Math.max(1, Math.round(ttlMs));
  const rows = await prisma.$queryRaw<{ key: string }[]>`
    INSERT INTO "SendLock" ("key", "owner", "expiresAt")
    VALUES (${key}, ${owner}, now() + (${ttl}::int * interval '1 millisecond'))
    ON CONFLICT ("key") DO UPDATE
      SET "owner" = EXCLUDED."owner", "expiresAt" = EXCLUDED."expiresAt"
      WHERE "SendLock"."expiresAt" < now()
    RETURNING "key"`;
  if (rows.length === 0) return { acquired: false };

  try {
    return { acquired: true, value: await fn() };
  } finally {
    await prisma.$executeRaw`
      DELETE FROM "SendLock"
      WHERE ("key" = ${key} AND "owner" = ${owner}) OR "expiresAt" < now() - interval '1 hour'`.catch((err) =>
      console.warn('[send-lock] Could not release claim; it expires on its own:', err)
    );
  }
}
