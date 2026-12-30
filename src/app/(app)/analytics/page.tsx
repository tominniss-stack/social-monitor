'use client';

import React, { useState, useEffect } from 'react';
import { Navbar } from '@/components/Navbar';
import { Loader2 } from 'lucide-react';
import clsx from 'clsx';
import { formatDistanceToNow } from 'date-fns';
import { apiFetch } from '@/lib/api-client';
import { CATEGORY_LABEL, PageHeader, SectionTitle } from '@/components/ui';

type WebhookStatus = 'HEALTHY' | 'IDLE' | 'NO_TRAFFIC';

interface AnalyticsStats {
  totalComments: number;
  answeredCount: number;
  needsAttentionCount: number;
  responseRatePercent: number;
  medianP1TtfrMinutes: number | null;
  medianP2TtfrMinutes: number | null;
  p1SampleSize: number;
  p2SampleSize: number;
  ingestionLatencySeconds: number | null;
  aiOverrideRatePercent: number;
  webhookStatus: WebhookStatus;
  lastWebhookAt: string | null;
  rateLimitBudgetUsedPercent: number;
  categoryBreakdown: Record<string, number>;
  sentimentBreakdown: Record<'POSITIVE' | 'NEUTRAL' | 'NEGATIVE', number>;
}

/** 18 → "18 min", 95 → "1.6 h" */
function fmtMinutes(v: number | null): string {
  if (v === null) return '–';
  if (v < 60) return `${Math.round(v)} min`;
  return `${trim1(v / 60)} h`;
}

/** 40 → "40 s", 600 → "10 min", 25200 → "7 h" */
function fmtSeconds(v: number | null): string {
  if (v === null) return '–';
  if (v < 90) return `${Math.round(v)} s`;
  if (v < 5400) return `${Math.round(v / 60)} min`;
  return `${trim1(v / 3600)} h`;
}

const trim1 = (n: number) => n.toFixed(1).replace(/\.0$/, '');

const WEBHOOK_LABEL: Record<WebhookStatus, string> = {
  HEALTHY: 'Receiving',
  IDLE: 'Quiet for a while',
  NO_TRAFFIC: 'Nothing received yet',
};

function Stat({
  label,
  value,
  detail,
  verdict,
}: {
  label: string;
  value: string;
  detail?: React.ReactNode;
  verdict?: { ok: boolean; text: string } | null;
}) {
  return (
    <div className="px-5 py-4 first:pl-0">
      <dt className="text-[13px] text-stone-500 dark:text-stone-400">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold tabular-nums tracking-tight text-stone-900 dark:text-stone-50">{value}</dd>
      {detail && <dd className="mt-1 text-xs text-stone-500 dark:text-stone-400">{detail}</dd>}
      {verdict && (
        <dd className={clsx('mt-0.5 text-xs font-medium', verdict.ok ? 'text-green-700 dark:text-green-400' : 'text-red-700 dark:text-red-400')}>
          {verdict.text}
        </dd>
      )}
    </div>
  );
}

const target = (v: number | null, minutes: number) => (v === null ? null : { ok: v <= minutes, text: v <= minutes ? 'On target' : 'Over target' });

export default function AnalyticsPage() {
  const [stats, setStats] = useState<AnalyticsStats | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function loadStats() {
      try {
        setLoading(true);
        const data = await apiFetch('/api/analytics');
        if (data.success) {
          setStats(data.stats);
        }
      } catch (err) {
        console.error('Failed to load stats:', err);
      } finally {
        setLoading(false);
      }
    }
    loadStats();
  }, []);

  return (
    <div className="flex min-h-screen flex-col">
      <Navbar />
      <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-8">
        <PageHeader title="Analytics" description="How quickly the team replies, and what people are writing about." />
        {loading ? (
          <div className="flex items-center gap-2 py-16 text-sm text-stone-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading
          </div>
        ) : !stats ? (
          <div className="py-16">
            <p className="text-sm font-medium text-stone-800 dark:text-stone-200">Analytics could not be loaded</p>
            <p className="mt-1 text-[13px] text-stone-500">Reload the page. If there are no comments yet, there is nothing to measure.</p>
          </div>
        ) : (
          <Report s={stats} />
        )}
      </main>
    </div>
  );
}

function Report({ s }: { s: AnalyticsStats }) {
  const categories = Object.entries(s.categoryBreakdown ?? {}).sort((a, b) => b[1] - a[1]);
  const categoryTotal = categories.reduce((sum, [, n]) => sum + n, 0);
  const maxCategory = Math.max(1, ...categories.map(([, n]) => n));
  const tone = s.sentimentBreakdown ?? { POSITIVE: 0, NEUTRAL: 0, NEGATIVE: 0 };
  const toneTotal = tone.POSITIVE + tone.NEUTRAL + tone.NEGATIVE;
  const pct = (n: number, of: number) => (of > 0 ? Math.round((n / of) * 100) : 0);

  return (
    <div className="space-y-10 pt-6">
      <section>
        <SectionTitle>Replies</SectionTitle>
        <dl className="grid grid-cols-2 divide-stone-200 border-y border-stone-200 dark:divide-stone-800 dark:border-stone-800 md:grid-cols-4 md:divide-x">
          <Stat
            label="First reply to P1"
            value={fmtMinutes(s.medianP1TtfrMinutes)}
            detail={`Median · target 30 min · ${s.p1SampleSize} answered`}
            verdict={target(s.medianP1TtfrMinutes, 30)}
          />
          <Stat
            label="First reply to P2"
            value={fmtMinutes(s.medianP2TtfrMinutes)}
            detail={`Median · target 60 min · ${s.p2SampleSize} answered`}
            verdict={target(s.medianP2TtfrMinutes, 60)}
          />
          <Stat
            label="Answered"
            value={`${s.responseRatePercent ?? 0}%`}
            detail={`${s.answeredCount ?? 0} of ${s.totalComments} comments · ${s.needsAttentionCount ?? 0} waiting`}
          />
          <Stat
            label="Triage corrected"
            value={`${s.aiOverrideRatePercent}%`}
            detail="Priority or category changed by a person, last 30 days"
            verdict={{ ok: s.aiOverrideRatePercent < 15, text: s.aiOverrideRatePercent < 15 ? 'Under 15%' : 'Above 15%: review the brand rules' }}
          />
        </dl>
      </section>

      <div className="grid gap-10 md:grid-cols-2">
        <section>
          <SectionTitle aside={`${categoryTotal} comments`}>By category</SectionTitle>
          {categoryTotal === 0 ? (
            <p className="text-[13px] text-stone-500">No comments yet.</p>
          ) : (
            <ul className="space-y-2.5">
              {categories.map(([cat, n]) => (
                <li key={cat} className="grid grid-cols-[7rem_1fr_4.5rem] items-center gap-3 text-[13px]">
                  <span className="text-stone-700 dark:text-stone-300">{CATEGORY_LABEL[cat] ?? cat}</span>
                  <span className="h-1.5 rounded-full bg-stone-100 dark:bg-stone-800">
                    <span className="block h-full rounded-full bg-stone-700 dark:bg-stone-300" style={{ width: `${(n / maxCategory) * 100}%` }} />
                  </span>
                  <span className="text-right tabular-nums text-stone-500 dark:text-stone-400">
                    {n} <span className="text-stone-400 dark:text-stone-500">· {pct(n, categoryTotal)}%</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <SectionTitle aside={`${toneTotal} comments`}>By tone</SectionTitle>
          {toneTotal === 0 ? (
            <p className="text-[13px] text-stone-500">No comments yet.</p>
          ) : (
            <>
              <div className="flex h-2 overflow-hidden rounded-full bg-stone-100 dark:bg-stone-800" aria-hidden>
                <span className="bg-green-600 dark:bg-green-500" style={{ width: `${pct(tone.POSITIVE, toneTotal)}%` }} />
                <span className="bg-stone-300 dark:bg-stone-600" style={{ width: `${pct(tone.NEUTRAL, toneTotal)}%` }} />
                <span className="bg-red-500" style={{ width: `${pct(tone.NEGATIVE, toneTotal)}%` }} />
              </div>
              <dl className="mt-3 grid grid-cols-3 gap-3 text-[13px]">
                {(
                  [
                    ['Positive', tone.POSITIVE, 'bg-green-600 dark:bg-green-500'],
                    ['Neutral', tone.NEUTRAL, 'bg-stone-300 dark:bg-stone-600'],
                    ['Negative', tone.NEGATIVE, 'bg-red-500'],
                  ] as const
                ).map(([label, n, dot]) => (
                  <div key={label}>
                    <dt className="flex items-center gap-1.5 text-stone-500 dark:text-stone-400">
                      <span aria-hidden className={clsx('h-2 w-2 rounded-full', dot)} />
                      {label}
                    </dt>
                    <dd className="mt-0.5 tabular-nums text-stone-900 dark:text-stone-100">
                      {n} <span className="text-stone-400">· {pct(n, toneTotal)}%</span>
                    </dd>
                  </div>
                ))}
              </dl>
            </>
          )}
        </section>
      </div>

      <section>
        <SectionTitle>Connection to Meta</SectionTitle>
        <dl className="divide-y divide-stone-200 border-y border-stone-200 text-[13px] dark:divide-stone-800 dark:border-stone-800">
          {(
            [
              [
                'Webhooks',
                <>
                  {WEBHOOK_LABEL[s.webhookStatus]}
                  {s.lastWebhookAt && (
                    <span className="text-stone-500 dark:text-stone-400">
                      {' '}
                      · last {formatDistanceToNow(new Date(s.lastWebhookAt), { addSuffix: true })}
                    </span>
                  )}
                </>,
                'Meta posts new comments here. The simulator does not count.',
              ],
              ['Delay', fmtSeconds(s.ingestionLatencySeconds), 'Median time from a comment being posted to it arriving here, last 7 days.'],
              ['Rate limit used', `${s.rateLimitBudgetUsedPercent}%`, 'From the last Meta API call this server made. Calls pause at 90%.'],
            ] as const
          ).map(([label, value, help]) => (
            <div key={label} className="grid grid-cols-[9rem_1fr] gap-4 py-3 sm:grid-cols-[9rem_12rem_1fr]">
              <dt className="text-stone-500 dark:text-stone-400">{label}</dt>
              <dd className="text-stone-900 dark:text-stone-100">{value}</dd>
              <dd className="col-span-2 text-xs text-stone-500 dark:text-stone-400 sm:col-span-1">{help}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
