import { ShieldOff } from 'lucide-react';
import { APP_NAME } from '@/lib/app-config';

/** Full-page state for a signed-in user who is not a member of any workspace. */
export function NoAccess({ email }: { email: string | null }) {
  return (
    <main className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 px-4">
      <div className="max-w-md w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center space-y-4 shadow-sm">
        <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-400">
          <ShieldOff className="h-5 w-5" />
        </div>
        <h1 className="text-lg font-semibold text-slate-900 dark:text-white">You don&apos;t have access yet</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {email ? (
            <>
              You&apos;re signed in as <span className="font-medium text-slate-900 dark:text-slate-200">{email}</span>, but
              this account isn&apos;t a member of any {APP_NAME} workspace.
            </>
          ) : (
            <>This account isn&apos;t a member of any {APP_NAME} workspace.</>
          )}
        </p>
        <p className="text-sm text-slate-600 dark:text-slate-400">Ask a workspace admin to add you, then reload this page.</p>
      </div>
    </main>
  );
}
