'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import clsx from 'clsx';
import { Sun, Moon } from 'lucide-react';
import { WebhookSimulatorModal } from './WebhookSimulatorModal';
import { useTheme } from './ThemeProvider';
import { apiFetch } from '@/lib/api-client';
import { APP_NAME } from '@/lib/app-config';

type WebhookStatus = 'HEALTHY' | 'IDLE' | 'NO_TRAFFIC';

/** Only states someone should notice get a line in the header; a healthy feed stays quiet. */
const WEBHOOK_NOTE: Record<WebhookStatus, { label: string; dot: string } | null> = {
  HEALTHY: null,
  IDLE: { label: 'Webhooks quiet', dot: 'bg-amber-500' },
  NO_TRAFFIC: { label: 'No webhooks yet', dot: 'bg-stone-400' },
};

const HEALTH_POLL_MS = 60_000;

const NAV_ITEMS = [
  { href: '/inbox', label: 'Inbox' },
  { href: '/insights', label: 'Content ideas' },
  { href: '/analytics', label: 'Analytics' },
  { href: '/settings', label: 'Settings' },
];

function Mark() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className="h-5 w-5 text-ink-700 dark:text-ink-300">
      <rect x="2.5" y="3.5" width="15" height="11" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path d="M6 17.5l2.5-3h3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M6.5 7.5h7M6.5 10.5h4.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

export function Navbar() {
  const pathname = usePathname();
  const [simulatorOpen, setSimulatorOpen] = useState(false);
  const { resolvedTheme, toggleTheme } = useTheme();
  const [health, setHealth] = useState<{
    webhookStatus: WebhookStatus;
    lastWebhookAt: string | null;
    metaMode?: 'demo' | 'live';
    simulatorEnabled?: boolean;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const data = await apiFetch('/api/health');
        if (!cancelled && data?.success) {
          setHealth({
            webhookStatus: data.webhookStatus,
            lastWebhookAt: data.lastWebhookAt ?? null,
            metaMode: data.metaMode,
            simulatorEnabled: data.simulatorEnabled,
          });
        }
      } catch {
        // Keep the last known state.
      }
    };
    load();
    const timer = setInterval(load, HEALTH_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  const note = health ? WEBHOOK_NOTE[health.webhookStatus] : null;

  return (
    <>
      <header className="sticky top-0 z-40 w-full border-b border-stone-200 bg-white dark:border-stone-800 dark:bg-stone-950">
        <div className="flex h-12 items-center justify-between gap-4 px-4 sm:px-5">
          <div className="flex h-full items-center gap-8">
            <Link href="/inbox" className="flex items-center gap-2 text-[15px] font-semibold tracking-tight text-stone-900 dark:text-stone-50">
              <Mark />
              {APP_NAME}
            </Link>

            <nav className="hidden h-full items-stretch gap-5 md:flex">
              {NAV_ITEMS.map((item) => {
                // `/` redirects to `/inbox`, so treat both as the inbox tab.
                const isActive =
                  pathname === item.href || (item.href === '/inbox' && (pathname === '/' || pathname.startsWith('/inbox')));
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={isActive ? 'page' : undefined}
                    className={clsx(
                      '-mb-px flex items-center border-b-2 text-[13px] transition-colors',
                      isActive
                        ? 'border-ink-600 font-medium text-stone-900 dark:border-ink-300 dark:text-stone-50'
                        : 'border-transparent text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100'
                    )}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-3 text-xs text-stone-500 dark:text-stone-400">
            {health?.metaMode === 'demo' && (
              <span className="hidden lg:inline" title="No Meta token is configured, so replies and hides are simulated.">
                Demo mode
              </span>
            )}
            {note && (
              <span
                className="hidden items-center gap-1.5 lg:flex"
                title={
                  health?.lastWebhookAt
                    ? `Last signed webhook: ${new Date(health.lastWebhookAt).toLocaleString('en-GB')}`
                    : 'No signed webhook received yet'
                }
              >
                <span aria-hidden className={clsx('h-1.5 w-1.5 rounded-full', note.dot)} />
                {note.label}
              </span>
            )}

            {health?.simulatorEnabled && (
              <button
                type="button"
                onClick={() => setSimulatorOpen(true)}
                className="rounded-md px-2 py-1 text-[13px] font-medium text-stone-600 hover:bg-stone-100 hover:text-stone-900 dark:text-stone-300 dark:hover:bg-stone-800 dark:hover:text-stone-50"
              >
                Test webhook
              </button>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle dark mode"
              title={resolvedTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="flex h-7 w-7 items-center justify-center rounded-md text-stone-500 hover:bg-stone-100 hover:text-stone-900 dark:text-stone-400 dark:hover:bg-stone-800 dark:hover:text-stone-100"
            >
              {resolvedTheme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </header>

      <WebhookSimulatorModal
        isOpen={simulatorOpen}
        onClose={() => setSimulatorOpen(false)}
        onEventSimulated={() => {
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('social_monitor_refresh'));
          }
        }}
      />
    </>
  );
}
