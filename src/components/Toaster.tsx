'use client';

import { useEffect, useState } from 'react';
import { TOAST_EVENT, type ToastDetail } from '@/lib/toast';

const AUTO_DISMISS_MS = 6000;
const MAX_VISIBLE = 4;

const KIND_STYLES: Record<ToastDetail['kind'], string> = {
  error: 'border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/80 text-rose-800 dark:text-rose-200',
  success: 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/80 text-emerald-800 dark:text-emerald-200',
  info: 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100',
};

/** Renders messages sent with `toast()`. Identical messages are shown once. */
export function Toaster() {
  const [toasts, setToasts] = useState<ToastDetail[]>([]);

  useEffect(() => {
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const dismiss = (id: string) => setToasts((prev) => prev.filter((t) => t.id !== id));

    const onToast = (e: Event) => {
      const detail = (e as CustomEvent<ToastDetail>).detail;
      setToasts((prev) => {
        if (prev.some((t) => t.id === detail.id)) return prev;
        return [...prev, detail].slice(-MAX_VISIBLE);
      });
      if (!detail.sticky) {
        clearTimeout(timers.get(detail.id));
        timers.set(
          detail.id,
          setTimeout(() => dismiss(detail.id), AUTO_DISMISS_MS)
        );
      }
    };

    window.addEventListener(TOAST_EVENT, onToast);
    return () => {
      window.removeEventListener(TOAST_EVENT, onToast);
      timers.forEach((t) => clearTimeout(t));
    };
  }, []);

  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-4 right-4 z-[100] flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2" aria-live="polite">
      {toasts.map((t) => (
        <div
          key={t.id}
          role={t.kind === 'error' ? 'alert' : 'status'}
          className={`flex items-start justify-between gap-3 rounded-lg border px-4 py-3 text-xs shadow-lg ${KIND_STYLES[t.kind]}`}
        >
          <span className="leading-relaxed">{t.message}</span>
          <button
            onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
            className="font-bold opacity-70 hover:opacity-100"
            aria-label="Dismiss notification"
          >
            &times;
          </button>
        </div>
      ))}
    </div>
  );
}
