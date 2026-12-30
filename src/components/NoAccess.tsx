import { APP_NAME } from '@/lib/app-config';

/** Full-page state for a signed-in user who is not a member of any workspace. */
export function NoAccess({ email }: { email: string | null }) {
  return (
    <main className="flex min-h-screen items-center justify-center px-6">
      <div className="w-full max-w-sm">
        <p className="text-sm font-semibold text-stone-900 dark:text-stone-50">{APP_NAME}</p>
        <h1 className="mt-6 text-xl font-semibold tracking-tight text-stone-900 dark:text-stone-50">You don&apos;t have access yet</h1>
        <p className="mt-3 text-sm leading-relaxed text-stone-600 dark:text-stone-400">
          {email ? (
            <>
              You&apos;re signed in as <span className="font-medium text-stone-900 dark:text-stone-200">{email}</span>, but this account
              isn&apos;t in a {APP_NAME} workspace.
            </>
          ) : (
            <>This account isn&apos;t in a {APP_NAME} workspace.</>
          )}
        </p>
        <p className="mt-3 text-sm leading-relaxed text-stone-600 dark:text-stone-400">Ask a workspace admin to add you, then reload this page.</p>
      </div>
    </main>
  );
}
