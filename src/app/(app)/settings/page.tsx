'use client';

import React, { useState, useEffect } from 'react';
import { Navbar } from '@/components/Navbar';
import { Loader2 } from 'lucide-react';
import clsx from 'clsx';
import { apiFetch } from '@/lib/api-client';
import { Button, PLATFORM_LABEL, PageHeader, inputClass } from '@/components/ui';
import { SIMULATOR_SCENARIOS, isSimulatorFailure } from '@/components/simulator-scenarios';

const FIELD_LABEL: Record<string, string> = {
  brandName: 'Brand name',
  toneGuidelines: 'How replies should sound',
  prohibitedPhrases: 'Never say',
  signOffStyle: 'Sign-off',
  escalationRules: 'When to escalate',
  bookingUrl: 'Booking link',
  supportEmail: 'Support email',
  docsUrl: 'Docs link',
};

function Field({ label, hint, children, htmlFor }: { label: string; hint?: string; children: React.ReactNode; htmlFor: string }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="block text-[13px] font-medium text-stone-800 dark:text-stone-200">
        {label}
      </label>
      {hint && <p className="mb-1.5 text-xs text-stone-500 dark:text-stone-400">{hint}</p>}
      <div className={hint ? '' : 'mt-1.5'}>{children}</div>
    </div>
  );
}

function Section({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-x-10 gap-y-4 border-b border-stone-200 py-8 last:border-b-0 dark:border-stone-800 md:grid-cols-[13rem_1fr]">
      <div>
        <h2 className="text-sm font-semibold text-stone-900 dark:text-stone-100">{title}</h2>
        {description && <p className="mt-1 text-[13px] leading-relaxed text-stone-500 dark:text-stone-400">{description}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

export default function SettingsPage() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);

  // Form State
  const [brandName, setBrandName] = useState('');
  const [toneGuidelines, setToneGuidelines] = useState('');
  const [prohibitedPhrases, setProhibitedPhrases] = useState('');
  const [signOffStyle, setSignOffStyle] = useState('');
  const [escalationRules, setEscalationRules] = useState('');
  const [bookingUrl, setBookingUrl] = useState('');
  const [supportEmail, setSupportEmail] = useState('');
  const [docsUrl, setDocsUrl] = useState('');
  const [saveError, setSaveError] = useState<string | null>(null);

  // Meta accounts
  const [accounts, setAccounts] = useState<any[]>([]);
  const [metaConfig, setMetaConfig] = useState<any>(null);
  // Real token validity (D-19): { valid, reason? } from GET /me?fields=id, or demo-mode reason.
  const [tokenStatus, setTokenStatus] = useState<{ valid: boolean; reason?: string } | null>(null);

  const [role, setRole] = useState<string | null>(null);
  const [simulatorEnabled, setSimulatorEnabled] = useState(false);

  // Simulation inline state
  const [simLoading, setSimLoading] = useState<string | null>(null);
  const [simResult, setSimResult] = useState<any | null>(null);

  useEffect(() => {
    async function loadSettings() {
      try {
        setLoading(true);
        const data = await apiFetch('/api/settings');
        if (data.success) {
          if (data.brandVoice) {
            setBrandName(data.brandVoice.brandName || data.workspace?.name || '');
            setToneGuidelines(data.brandVoice.toneGuidelines || '');
            setProhibitedPhrases(
              Array.isArray(data.brandVoice.prohibitedPhrases)
                ? data.brandVoice.prohibitedPhrases.join(', ')
                : ''
            );
            setSignOffStyle(data.brandVoice.signOffStyle || '');
            setEscalationRules(data.brandVoice.escalationRules || '');
            setBookingUrl(data.brandVoice.bookingUrl || '');
            setSupportEmail(data.brandVoice.supportEmail || '');
            setDocsUrl(data.brandVoice.docsUrl || '');
          }
          setAccounts(data.accounts || []);
          setMetaConfig(data.metaConfig || null);
          setTokenStatus(data.tokenStatus || null);
          setRole(data.workspace?.role ?? null);
          setSimulatorEnabled(Boolean(data.simulatorEnabled));
        }
      } catch (err) {
        console.error('Failed to load settings:', err);
      } finally {
        setLoading(false);
      }
    }
    loadSettings();
  }, []);

  const handleSaveBrandVoice = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedSuccess(false);
    setSaveError(null);

    try {
      const data = await apiFetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          brandName,
          toneGuidelines,
          prohibitedPhrases,
          signOffStyle,
          escalationRules,
          bookingUrl,
          supportEmail,
          docsUrl,
        }),
      }, { quiet: true });
      if (data.success) {
        setSavedSuccess(true);
        setTimeout(() => setSavedSuccess(false), 4000);
      } else {
        const fieldErrors = data.details?.fieldErrors as Record<string, string[]> | undefined;
        const firstField = fieldErrors && Object.entries(fieldErrors).find(([, v]) => v?.length);
        setSaveError(firstField ? `${FIELD_LABEL[firstField[0]] ?? firstField[0]}: ${firstField[1][0]}` : data.error || 'Could not save settings.');
      }
    } catch (err) {
      console.error('Failed to save settings:', err);
      setSaveError('Could not save settings. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  };

  const handleRunSimulator = async (scenario: string) => {
    setSimLoading(scenario);
    setSimResult(null);
    try {
      const data = await apiFetch('/api/webhooks/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenario }),
      });
      setSimResult(data);
    } catch (err: any) {
      setSimResult({ error: err.message });
    } finally {
      setSimLoading(null);
    }
  };

  const isDemoToken = tokenStatus !== null && !tokenStatus.valid && (tokenStatus.reason || '').startsWith('demo mode');
  const token =
    tokenStatus === null
      ? { text: 'Checking', className: 'text-stone-500' }
      : tokenStatus.valid
        ? { text: 'Verified', className: 'text-green-700 dark:text-green-400' }
        : isDemoToken
          ? { text: 'Not set, so the app runs in demo mode', className: 'text-stone-700 dark:text-stone-300' }
          : { text: `Rejected by Meta${tokenStatus.reason ? `: ${tokenStatus.reason}` : ''}`, className: 'text-red-700 dark:text-red-400' };
  const canEdit = role === 'ADMIN';

  return (
    <div className="flex min-h-screen flex-col">
      <Navbar />
      <main className="mx-auto w-full max-w-4xl flex-1 px-6 py-8">
        <PageHeader title="Settings" description="How suggested replies should sound, and which accounts Comment Desk watches." />

        {loading ? (
          <div className="flex items-center gap-2 py-16 text-sm text-stone-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading
          </div>
        ) : (
          <>
            <Section title="Brand voice" description="Used for every suggested reply and when sorting new comments.">
              <form onSubmit={handleSaveBrandVoice}>
                <fieldset disabled={!canEdit} className="space-y-5">
                  {!canEdit && (
                    <p className="rounded-md bg-stone-100 px-3 py-2 text-[13px] text-stone-600 dark:bg-stone-900 dark:text-stone-400">
                      Only workspace admins can change these.
                    </p>
                  )}
                  <Field label="Brand name" htmlFor="brandName">
                    <input id="brandName" type="text" value={brandName} onChange={(e) => setBrandName(e.target.value)} className={inputClass} required />
                  </Field>
                  <Field label="How replies should sound" hint="Brief it as you would a new team member." htmlFor="tone">
                    <textarea
                      id="tone"
                      rows={4}
                      value={toneGuidelines}
                      onChange={(e) => setToneGuidelines(e.target.value)}
                      placeholder="Friendly and direct. UK spelling. No promises about pricing or release dates."
                      className={clsx(inputClass, 'leading-relaxed')}
                    />
                  </Field>
                  <Field label="Never say" hint="Comma-separated. Drafts will not use these phrases." htmlFor="prohibited">
                    <input
                      id="prohibited"
                      type="text"
                      value={prohibitedPhrases}
                      onChange={(e) => setProhibitedPhrases(e.target.value)}
                      placeholder="guaranteed results, no refunds"
                      className={inputClass}
                    />
                  </Field>
                  <Field label="Sign-off" htmlFor="signoff">
                    <input
                      id="signoff"
                      type="text"
                      value={signOffStyle}
                      onChange={(e) => setSignOffStyle(e.target.value)}
                      placeholder="Thanks, the Acme team"
                      className={inputClass}
                    />
                  </Field>
                  <Field label="When to escalate" hint="Comments that match are marked Escalated for a person to handle." htmlFor="escalation">
                    <textarea
                      id="escalation"
                      rows={3}
                      value={escalationRules}
                      onChange={(e) => setEscalationRules(e.target.value)}
                      placeholder="Legal threats, security issues, data deletion requests, billing disputes over £500."
                      className={clsx(inputClass, 'leading-relaxed')}
                    />
                  </Field>
                  <div>
                    <p className="text-[13px] font-medium text-stone-800 dark:text-stone-200">Links drafts may use</p>
                    <p className="mb-1.5 text-xs text-stone-500 dark:text-stone-400">
                      Drafts only link to these. Leave one empty and drafts ask the person to send a direct message instead.
                    </p>
                    <div className="grid gap-3 sm:grid-cols-3">
                      {[
                        { id: 'bookingUrl', label: 'Booking link', value: bookingUrl, set: setBookingUrl, placeholder: 'https://…', type: 'url' },
                        { id: 'supportEmail', label: 'Support email', value: supportEmail, set: setSupportEmail, placeholder: 'help@…', type: 'email' },
                        { id: 'docsUrl', label: 'Docs link', value: docsUrl, set: setDocsUrl, placeholder: 'https://…', type: 'url' },
                      ].map((f) => (
                        <label key={f.id} htmlFor={f.id} className="block text-xs text-stone-500 dark:text-stone-400">
                          {f.label}
                          <input
                            id={f.id}
                            type={f.type}
                            value={f.value}
                            onChange={(e) => f.set(e.target.value)}
                            placeholder={f.placeholder}
                            className={clsx(inputClass, 'mt-1')}
                          />
                        </label>
                      ))}
                    </div>
                  </div>

                  {saveError && (
                    <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                      {saveError}
                    </p>
                  )}

                  {canEdit && (
                    <div className="flex items-center gap-3">
                      <Button type="submit" variant="primary" disabled={saving}>
                        {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        Save
                      </Button>
                      {savedSuccess && (
                        <span role="status" className="text-[13px] text-green-700 dark:text-green-400">
                          Saved
                        </span>
                      )}
                    </div>
                  )}
                </fieldset>
              </form>
            </Section>

            <Section title="Meta accounts" description="Pages and profiles whose comments arrive here.">
              {accounts.length === 0 ? (
                <p className="text-[13px] text-stone-500">No accounts connected.</p>
              ) : (
                <ul className="divide-y divide-stone-200 border-y border-stone-200 dark:divide-stone-800 dark:border-stone-800">
                  {accounts.map((acc) => (
                    <li key={acc.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 text-[13px]">
                      <div className="min-w-0">
                        <span className="font-medium text-stone-900 dark:text-stone-100">{acc.name}</span>
                        <span className="ml-2 text-stone-500 dark:text-stone-400">
                          {PLATFORM_LABEL[acc.platform] ?? acc.platform}
                          {acc.handle ? ` · ${acc.handle}` : ''}
                        </span>
                      </div>
                      <div className="flex items-baseline gap-3 text-xs text-stone-500 dark:text-stone-400">
                        <span className="font-mono">{acc.externalAccountId}</span>
                        <span className={acc.isActive ? '' : 'text-amber-700 dark:text-amber-400'}>{acc.isActive ? 'Active' : 'Paused'}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <dl className="mt-5 space-y-2 text-[13px]">
                <div className="flex gap-4">
                  <dt className="w-36 shrink-0 text-stone-500 dark:text-stone-400">Access token</dt>
                  <dd className={clsx('min-w-0 break-words', token.className)}>{token.text}</dd>
                </div>
                <div className="flex gap-4">
                  <dt className="w-36 shrink-0 text-stone-500 dark:text-stone-400">Webhook signatures</dt>
                  <dd className="text-stone-700 dark:text-stone-300">Checked against your Meta app secret on every request</dd>
                </div>
                <div className="flex gap-4">
                  <dt className="w-36 shrink-0 text-stone-500 dark:text-stone-400">Deletions</dt>
                  <dd className="text-stone-700 dark:text-stone-300">A comment deleted on Meta is deleted here too</dd>
                </div>
                <div className="flex gap-4">
                  <dt className="w-36 shrink-0 text-stone-500 dark:text-stone-400">Graph API</dt>
                  <dd className="font-mono text-xs text-stone-700 dark:text-stone-300">{metaConfig?.apiVersion || '–'}</dd>
                </div>
              </dl>
            </Section>

            {simulatorEnabled && (
              <Section
                title="Test webhooks"
                description="Sends a sample event through the same pipeline a real Meta webhook uses. It only ever changes comments it created itself."
              >
                <ul className="divide-y divide-stone-200 border-y border-stone-200 dark:divide-stone-800 dark:border-stone-800">
                  {SIMULATOR_SCENARIOS.map((sc) => (
                    <li key={sc.id} className="flex items-center justify-between gap-4 py-3">
                      <div className="min-w-0 text-[13px]">
                        <p className="font-medium text-stone-900 dark:text-stone-100">{sc.title}</p>
                        <p className="text-xs text-stone-500 dark:text-stone-400">{sc.expect}</p>
                      </div>
                      <Button onClick={() => handleRunSimulator(sc.id)} disabled={Boolean(simLoading)}>
                        {simLoading === sc.id && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        Send
                      </Button>
                    </li>
                  ))}
                </ul>
                {simResult && (
                  <div className="mt-4 text-[13px]">
                    <p className={isSimulatorFailure(simResult) ? 'text-red-700 dark:text-red-400' : 'text-stone-700 dark:text-stone-300'}>
                      {isSimulatorFailure(simResult)
                        ? `Failed: ${simResult.error || 'unknown error'}`
                        : 'Sent. Check the inbox for the result.'}
                    </p>
                    <details className="mt-2">
                      <summary className="cursor-pointer text-xs text-stone-500 hover:text-stone-800 dark:hover:text-stone-200">Response</summary>
                      <pre className="mt-2 max-h-48 overflow-auto rounded-md bg-stone-100 p-3 font-mono text-[11px] text-stone-700 dark:bg-stone-900 dark:text-stone-300">
                        {JSON.stringify(simResult, null, 2)}
                      </pre>
                    </details>
                  </div>
                )}
              </Section>
            )}
          </>
        )}
      </main>
    </div>
  );
}
