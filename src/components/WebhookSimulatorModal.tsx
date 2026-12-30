'use client';

import React, { useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { Button, inputClass } from './ui';
import { SIMULATOR_SCENARIOS, isSimulatorFailure } from './simulator-scenarios';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onEventSimulated: () => void;
}

export function WebhookSimulatorModal({ isOpen, onClose, onEventSimulated }: Props) {
  const [loadingScenario, setLoadingScenario] = useState<string | null>(null);
  const [result, setResult] = useState<any>(null);
  const [customComment, setCustomComment] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSimulate = async (scenarioId: string) => {
    setLoadingScenario(scenarioId);
    setResult(null);
    try {
      const data = await apiFetch('/api/webhooks/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenario: scenarioId, customComment: customComment.trim() || undefined }),
      });
      setResult(data);
      onEventSimulated();
    } catch (err: any) {
      setResult({ error: err.message });
    } finally {
      setLoadingScenario(null);
    }
  };

  const failed = result && isSimulatorFailure(result);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-stone-950/40 p-4 pt-[10vh]" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="simulator-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-lg border border-stone-200 bg-white shadow-xl dark:border-stone-800 dark:bg-stone-900"
      >
        <div className="flex items-start justify-between gap-4 border-b border-stone-200 px-5 py-4 dark:border-stone-800">
          <div>
            <h2 id="simulator-title" className="text-sm font-semibold text-stone-900 dark:text-stone-50">
              Test webhook
            </h2>
            <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">
              Sends a sample comment event through the normal pipeline, without Meta.
            </p>
          </div>
          <button
            type="button"
            autoFocus
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-900 dark:hover:bg-stone-800 dark:hover:text-stone-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4">
          <label className="block text-[13px] font-medium text-stone-800 dark:text-stone-200">
            Comment text <span className="font-normal text-stone-500">(optional, for the first three)</span>
            <input
              type="text"
              placeholder="Leave empty to use the sample text"
              value={customComment}
              onChange={(e) => setCustomComment(e.target.value)}
              className={`${inputClass} mt-1.5`}
            />
          </label>

          <ul className="divide-y divide-stone-200 border-y border-stone-200 dark:divide-stone-800 dark:border-stone-800">
            {SIMULATOR_SCENARIOS.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-4 py-2.5">
                <div className="min-w-0 text-[13px]">
                  <p className="font-medium text-stone-900 dark:text-stone-100">{s.title}</p>
                  <p className="text-xs text-stone-500 dark:text-stone-400">{s.expect}</p>
                </div>
                <Button onClick={() => handleSimulate(s.id)} disabled={Boolean(loadingScenario)}>
                  {loadingScenario === s.id && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Send
                </Button>
              </li>
            ))}
          </ul>

          {result && (
            <div className="text-[13px]" role={failed ? 'alert' : 'status'}>
              <p className={failed ? 'text-red-700 dark:text-red-400' : 'text-stone-700 dark:text-stone-300'}>
                {failed ? `Failed: ${result.error || 'unknown error'}` : 'Sent. The inbox has been refreshed.'}
              </p>
              <details className="mt-2">
                <summary className="cursor-pointer text-xs text-stone-500 hover:text-stone-800 dark:hover:text-stone-200">Response</summary>
                <pre className="mt-2 max-h-48 overflow-auto rounded-md bg-stone-100 p-3 font-mono text-[11px] text-stone-700 dark:bg-stone-950 dark:text-stone-300">
                  {JSON.stringify(result, null, 2)}
                </pre>
              </details>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
