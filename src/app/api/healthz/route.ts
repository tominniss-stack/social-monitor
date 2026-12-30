import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/**
 * Unauthenticated liveness probe for Docker HEALTHCHECK, Coolify and uptime
 * monitors (L-7). Returns no data about the workspace, accounts or config.
 * Listed in PUBLIC_PATHS; it does not touch the database so a DB outage does
 * not cause restart loops. Use the authenticated /api/health for detail.
 */
export function GET() {
  return NextResponse.json({ status: 'ok' }, { headers: { 'Cache-Control': 'no-store' } });
}
