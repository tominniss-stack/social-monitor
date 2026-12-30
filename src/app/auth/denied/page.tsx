import Link from 'next/link';
import { APP_NAME } from '@/lib/app-config';

export const metadata = {
  title: 'Not signed in',
};

export default function AccessDeniedPage() {
  return (
    <main className="flex min-h-screen items-center justify-center px-6">
      <div className="w-full max-w-sm">
        <p className="text-sm font-semibold text-stone-900 dark:text-stone-50">{APP_NAME}</p>
        <h1 className="mt-6 text-xl font-semibold tracking-tight text-stone-900 dark:text-stone-50">You&apos;re not signed in</h1>
        <p className="mt-3 text-sm leading-relaxed text-stone-600 dark:text-stone-400">
          We couldn&apos;t confirm who you are. Your sign-in may have expired. Sign in again to continue.
        </p>
        <Link
          href="/"
          className="mt-6 inline-flex items-center rounded-md bg-ink-700 px-3.5 py-1.5 text-[13px] font-medium text-white hover:bg-ink-800 dark:bg-ink-300 dark:text-ink-950 dark:hover:bg-ink-200"
        >
          Sign in again
        </Link>
      </div>
    </main>
  );
}
