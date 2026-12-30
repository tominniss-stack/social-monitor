import { prisma } from '@/lib/prisma';

/**
 * Daily OpenAI spend guard (D-20 / SEC-8).
 *
 * Every OpenAI-backed code path calls `assertBudget(kind)` before making the
 * request. The call is counted atomically in `LlmUsageDay` (upsert + increment)
 * and `LlmBudgetExceededError` is thrown once the day's call count passes
 * `LLM_DAILY_CALL_LIMIT` (default 500). Interactive calls ('tone', 'clustering')
 * also enforce a separate cap (`LLM_INTERACTIVE_DAILY_LIMIT`, default 40% of
 * total) so user bursts can never starve automated webhook triage.
 *
 * Fail-open: if the budget table is unreachable we warn and allow the call —
 * the budget must never be the reason a webhook comment goes untriaged. An
 * in-memory mirror keeps the limit effective within a process even if the DB
 * blips.
 */

export type LlmCallKind = 'triage' | 'tone' | 'clustering' | 'embedding';

const DEFAULT_DAILY_CALL_LIMIT = 500;
const INTERACTIVE_KINDS: ReadonlySet<LlmCallKind> = new Set(['tone', 'clustering']);

/** Rough per-call token estimates used only for the `estTokens` column. */
const EST_TOKENS: Record<LlmCallKind, number> = {
  triage: 1200,
  tone: 600,
  clustering: 3000,
  embedding: 200,
};

export class LlmBudgetExceededError extends Error {
  constructor(
    public readonly day: string,
    public readonly calls: number,
    public readonly limit: number
  ) {
    super(`Daily AI budget exceeded (${calls}/${limit} calls on ${day} UTC).`);
    this.name = 'LlmBudgetExceededError';
  }
}

export function getDailyCallLimit(): number {
  const raw = Number(process.env.LLM_DAILY_CALL_LIMIT);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : DEFAULT_DAILY_CALL_LIMIT;
}

/**
 * Separate cap for user-triggered calls ('tone', 'clustering') so interactive
 * bursts can never starve automated webhook triage/embeddings. Defaults to 40%
 * of the total daily call limit.
 */
export function getInteractiveDailyLimit(): number {
  const raw = Number(process.env.LLM_INTERACTIVE_DAILY_LIMIT);
  if (Number.isFinite(raw) && raw > 0) return Math.floor(raw);
  return Math.max(1, Math.floor(getDailyCallLimit() * 0.4));
}

/** 'YYYY-MM-DD' in UTC — the counter resets at midnight UTC. */
export function currentUsageDay(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

// In-memory mirrors (per process). Keyed by day so they self-reset.
const memory: { day: string; calls: number; interactiveCalls: number } = {
  day: '',
  calls: 0,
  interactiveCalls: 0,
};

function bumpMemory(day: string, isInteractive: boolean): { calls: number; interactiveCalls: number } {
  if (memory.day !== day) {
    memory.day = day;
    memory.calls = 0;
    memory.interactiveCalls = 0;
  }
  memory.calls += 1;
  if (isInteractive) memory.interactiveCalls += 1;
  return { calls: memory.calls, interactiveCalls: memory.interactiveCalls };
}

/**
 * Counts one call of `kind` for today and throws when over budget.
 * Interactive calls ('tone', 'clustering') also enforce a separate cap so they
 * cannot exhaust the budget reserved for live webhook triage.
 * Resolves normally (fail-open) if the database cannot be reached.
 */
export async function assertBudget(kind: LlmCallKind): Promise<void> {
  const day = currentUsageDay();
  const limit = getDailyCallLimit();
  const isInteractive = INTERACTIVE_KINDS.has(kind);
  const { calls: memoryCalls, interactiveCalls } = bumpMemory(day, isInteractive);

  if (isInteractive) {
    const interactiveLimit = getInteractiveDailyLimit();
    if (interactiveCalls > interactiveLimit) {
      throw new LlmBudgetExceededError(day, interactiveCalls, interactiveLimit);
    }
  }

  let calls = memoryCalls;
  try {
    const row = await prisma.llmUsageDay.upsert({
      where: { day },
      create: { day, calls: 1, estTokens: EST_TOKENS[kind] },
      update: { calls: { increment: 1 }, estTokens: { increment: EST_TOKENS[kind] } },
      select: { calls: true },
    });
    calls = Math.max(row.calls, memoryCalls);
  } catch (err) {
    console.warn(`[llm-budget] Budget table unreachable; failing open for ${kind}:`, err);
  }

  if (calls > limit) {
    throw new LlmBudgetExceededError(day, calls, limit);
  }
}

/** Snapshot for diagnostics; never throws. */
export async function getBudgetStatus(): Promise<{ day: string; calls: number; limit: number }> {
  const day = currentUsageDay();
  const limit = getDailyCallLimit();
  try {
    const row = await prisma.llmUsageDay.findUnique({ where: { day }, select: { calls: true } });
    return { day, calls: row?.calls ?? 0, limit };
  } catch {
    return { day, calls: memory.day === day ? memory.calls : 0, limit };
  }
}
