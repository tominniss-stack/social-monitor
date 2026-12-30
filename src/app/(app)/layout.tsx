import { redirect } from 'next/navigation';
import { requireMembership, ForbiddenError } from '@/lib/auth/workspace';
import { getCurrentUser, UnauthenticatedError } from '@/lib/auth/session';
import { NoAccess } from '@/components/NoAccess';

/**
 * Gate for every dashboard page. The proxy has already verified identity; this
 * checks workspace membership on the server so a signed-in user without access
 * sees an explanation instead of an empty dashboard whose API calls all fail.
 * API routes still enforce roles themselves.
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  try {
    await requireMembership();
  } catch (err) {
    if (err instanceof UnauthenticatedError) redirect('/auth/denied');
    if (err instanceof ForbiddenError && err.code === 'no_membership') {
      const user = await getCurrentUser().catch(() => null);
      return <NoAccess email={user?.email ?? null} />;
    }
    throw err;
  }
  return <>{children}</>;
}
