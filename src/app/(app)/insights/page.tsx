'use client';

import React, { useState, useEffect } from 'react';
import { Navbar } from '@/components/Navbar';
import { Loader2, X } from 'lucide-react';
import { format } from 'date-fns';
import { apiFetch } from '@/lib/api-client';
import { Button, CATEGORY_LABEL, PLATFORM_LABEL, PageHeader } from '@/components/ui';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export default function InsightsPage() {
  const [clusters, setClusters] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [totalQuestions, setTotalQuestions] = useState(0);
  const [topTopic, setTopTopic] = useState('');
  const [selectedClusterForDrawer, setSelectedClusterForDrawer] = useState<any | null>(null);

  const fetchInsights = async () => {
    try {
      setLoading(true);
      const data = await apiFetch('/api/insights');
      if (data.success) {
        setClusters(data.clusters);
        setTotalQuestions(data.totalQuestionsAnalysed || 0);
        // The API's topEmergingTopic is the newest cluster; show the one with the most comments.
        const biggest = (data.clusters ?? []).reduce(
          (best: any, c: any) => (!best || (c.commentCount ?? 0) > (best.commentCount ?? 0) ? c : best),
          null
        );
        setTopTopic(biggest?.themeTitle || '');
      }
    } catch (err) {
      console.error('Failed to load insights:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // Initial load: the loading flag is set as the request starts, which is intended.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchInsights();
  }, []);

  const handleGenerateClusters = async () => {
    try {
      setGenerating(true);
      const data = await apiFetch('/api/insights/generate', { method: 'POST' });
      if (data.success) {
        await fetchInsights();
      }
    } catch (err) {
      console.error('Failed to generate clusters:', err);
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col">
      <Navbar />

      <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-8">
        <PageHeader
          title="Content ideas"
          description="Questions your audience keeps asking, grouped into topics worth a post. Comments are anonymised before they are grouped."
          actions={
            <Button variant="primary" onClick={handleGenerateClusters} disabled={generating}>
              {generating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {generating ? 'Grouping comments' : 'Find new topics'}
            </Button>
          }
        />

        {!loading && (totalQuestions > 0 || clusters.length > 0) && (
          <p className="mt-4 text-[13px] text-stone-500 dark:text-stone-400">
            {plural(totalQuestions, 'question')} in the last 30 days, {plural(clusters.length, 'topic')}.
            {topTopic && (
              <>
                {' '}
                Biggest: <span className="text-stone-800 dark:text-stone-200">{topTopic}</span>.
              </>
            )}
          </p>
        )}

        {loading ? (
          <div className="flex items-center gap-2 py-16 text-sm text-stone-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading
          </div>
        ) : clusters.length === 0 ? (
          <div className="py-16">
            <p className="text-sm font-medium text-stone-800 dark:text-stone-200">No topics yet</p>
            <p className="mt-1 max-w-md text-[13px] text-stone-500 dark:text-stone-400">
              Once there are a few questions in the inbox, choose Find new topics to group them.
            </p>
          </div>
        ) : (
          <ol className="mt-2 divide-y divide-stone-200 dark:divide-stone-800">
            {clusters.map((cluster) => (
              <li key={cluster.id} className="py-6">
                <div className="flex items-baseline justify-between gap-4">
                  <h2 className="text-base font-semibold text-stone-900 dark:text-stone-50">{cluster.themeTitle}</h2>
                  <span className="shrink-0 text-xs tabular-nums text-stone-500 dark:text-stone-400">
                    {plural(cluster.commentCount, 'comment')}
                  </span>
                </div>
                <p className="mt-2 text-sm leading-relaxed text-stone-600 dark:text-stone-300">{cluster.summaryInsight}</p>
                <dl className="mt-3 space-y-1.5 text-sm">
                  <div className="flex gap-3">
                    <dt className="w-16 shrink-0 text-stone-400 dark:text-stone-500">Idea</dt>
                    <dd className="leading-relaxed text-stone-800 dark:text-stone-200">{cluster.suggestedContentAngle}</dd>
                  </div>
                  {cluster.recommendedFormats?.length > 0 && (
                    <div className="flex gap-3">
                      <dt className="w-16 shrink-0 text-stone-400 dark:text-stone-500">Formats</dt>
                      <dd className="text-stone-600 dark:text-stone-300">{cluster.recommendedFormats.join(', ')}</dd>
                    </div>
                  )}
                </dl>
                <div className="mt-3 flex items-center gap-4 text-xs text-stone-400 dark:text-stone-500">
                  <button
                    type="button"
                    onClick={() => setSelectedClusterForDrawer(cluster)}
                    className="text-[13px] text-ink-600 underline-offset-2 hover:underline dark:text-ink-300"
                  >
                    Read the comments
                  </button>
                  <span>Grouped {format(new Date(cluster.createdAt), 'd MMM yyyy')}</span>
                </div>
              </li>
            ))}
          </ol>
        )}
      </main>

      {selectedClusterForDrawer && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/40 p-4"
          onClick={() => setSelectedClusterForDrawer(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="evidence-title"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.key === 'Escape' && setSelectedClusterForDrawer(null)}
            className="w-full max-w-lg rounded-lg border border-stone-200 bg-white shadow-xl dark:border-stone-800 dark:bg-stone-900"
          >
            <div className="flex items-start justify-between gap-4 border-b border-stone-200 px-5 py-4 dark:border-stone-800">
              <div>
                <h3 id="evidence-title" className="text-sm font-semibold text-stone-900 dark:text-stone-50">
                  {selectedClusterForDrawer.themeTitle}
                </h3>
                <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">The comments behind this topic, anonymised.</p>
              </div>
              <button
                type="button"
                autoFocus
                onClick={() => setSelectedClusterForDrawer(null)}
                aria-label="Close"
                className="rounded p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-900 dark:hover:bg-stone-800 dark:hover:text-stone-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="max-h-96 divide-y divide-stone-100 overflow-y-auto px-5 dark:divide-stone-800">
              {(selectedClusterForDrawer.evidence?.length ?? 0) === 0 ? (
                <p className="py-4 text-[13px] text-stone-500">
                  The source comments are no longer available. They may have been deleted on request.
                </p>
              ) : (
                selectedClusterForDrawer.evidence.map((ev: any) => (
                  <figure key={ev.id} className="py-3">
                    <blockquote className="text-sm leading-relaxed text-stone-800 dark:text-stone-200">{ev.redactedBody}</blockquote>
                    <figcaption className="mt-1 text-xs text-stone-400 dark:text-stone-500">
                      {[
                        PLATFORM_LABEL[ev.platform] ?? ev.platform,
                        ev.category ? (CATEGORY_LABEL[ev.category] ?? ev.category) : null,
                        ev.publishedAt ? format(new Date(ev.publishedAt), 'd MMM') : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </figcaption>
                  </figure>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
