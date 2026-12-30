import React from 'react';
import clsx from 'clsx';

/* Shared building blocks so every page uses the same few styles. */

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

const BUTTON_BASE =
  'inline-flex items-center justify-center gap-1.5 rounded-md text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50';

const BUTTON_VARIANT: Record<ButtonVariant, string> = {
  primary: 'bg-ink-700 px-3.5 py-1.5 text-white hover:bg-ink-800 dark:bg-ink-300 dark:text-ink-950 dark:hover:bg-ink-200',
  secondary:
    'border border-stone-300 bg-white px-3 py-1.5 text-stone-800 hover:bg-stone-100 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200 dark:hover:bg-stone-800',
  ghost: 'px-2 py-1.5 text-stone-600 hover:bg-stone-100 hover:text-stone-900 dark:text-stone-400 dark:hover:bg-stone-800 dark:hover:text-stone-100',
  danger: 'px-2 py-1.5 text-red-700 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40',
};

export function Button({
  variant = 'secondary',
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return <button type="button" className={clsx(BUTTON_BASE, BUTTON_VARIANT[variant], className)} {...props} />;
}

export const inputClass =
  'w-full rounded-md border border-stone-300 bg-white px-2.5 py-1.5 text-sm text-stone-900 placeholder:text-stone-400 focus:border-ink-500 focus:outline-none focus:ring-1 focus:ring-ink-500 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-100 dark:placeholder:text-stone-500';

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex items-end justify-between gap-6 border-b border-stone-200 pb-5 dark:border-stone-800">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight text-stone-900 dark:text-stone-50">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-sm text-stone-500 dark:text-stone-400">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

export function SectionTitle({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-baseline justify-between gap-3">
      <h2 className="text-sm font-semibold text-stone-900 dark:text-stone-100">{children}</h2>
      {aside && <div className="text-xs text-stone-500 dark:text-stone-400">{aside}</div>}
    </div>
  );
}

/* ---- Domain labels -------------------------------------------------------- */

export type Priority = 'P1_CRITICAL' | 'P2_HIGH' | 'P3_STANDARD' | 'P4_LOW';

export const PRIORITY_LABEL: Record<Priority, string> = {
  P1_CRITICAL: 'P1 · Urgent',
  P2_HIGH: 'P2 · High',
  P3_STANDARD: 'P3 · Normal',
  P4_LOW: 'P4 · Low',
};

export const CATEGORY_LABEL: Record<string, string> = {
  LEAD_ENQUIRY: 'Sales lead',
  PRODUCT_QUESTION: 'Question',
  COMPLAINT_SUPPORT: 'Complaint',
  PRAISE: 'Praise',
  GENERAL_CHAT: 'Chat',
  SPAM_TROLL: 'Spam',
};

export const SENTIMENT_LABEL: Record<string, string> = {
  POSITIVE: 'Positive',
  NEUTRAL: 'Neutral',
  NEGATIVE: 'Negative',
};

export const PLATFORM_LABEL: Record<string, string> = {
  FACEBOOK: 'Facebook',
  INSTAGRAM: 'Instagram',
};

const PRIORITY_DOT: Record<Priority, string> = {
  P1_CRITICAL: 'bg-red-600 dark:bg-red-500',
  P2_HIGH: 'bg-amber-500',
  P3_STANDARD: 'bg-stone-300 dark:bg-stone-600',
  P4_LOW: 'border border-stone-300 dark:border-stone-600',
};

const PRIORITY_TEXT: Record<Priority, string> = {
  P1_CRITICAL: 'text-red-700 dark:text-red-400',
  P2_HIGH: 'text-amber-700 dark:text-amber-400',
  P3_STANDARD: 'text-stone-500 dark:text-stone-400',
  P4_LOW: 'text-stone-500 dark:text-stone-400',
};

/** Coloured only when it matters: P1 red, P2 amber, the rest grey. */
export function PriorityMark({ priority, short = false }: { priority: Priority; short?: boolean }) {
  return (
    <span className={clsx('inline-flex items-center gap-1.5 font-medium', PRIORITY_TEXT[priority])}>
      <span aria-hidden className={clsx('h-2 w-2 shrink-0 rounded-full', PRIORITY_DOT[priority])} />
      {short ? priority.slice(0, 2) : PRIORITY_LABEL[priority]}
    </span>
  );
}

/** "now", "4m", "3h", "2d", then a date: compact enough for a list row. */
export function shortAgo(date: string | Date, now: number = Date.now()): string {
  const t = new Date(date).getTime();
  const mins = Math.max(0, Math.round((now - t) / 60_000));
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins}m`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d`;
  return new Date(date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}
