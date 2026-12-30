/**
 * Central OpenAI configuration (L-11). Model IDs are read at call time so a
 * model retirement or swap is an env change, not a deploy.
 *
 *   OPENAI_TRIAGE_MODEL     default gpt-4o-mini  (per-comment classification + draft)
 *   OPENAI_REASONING_MODEL  default gpt-4o       (tone rewrites, insight briefs)
 *   OPENAI_EMBEDDING_MODEL  default text-embedding-3-small (must support 1536 dimensions)
 *   OPENAI_BASE_URL         optional OpenAI-compatible endpoint (also read by @ai-sdk/openai)
 */

const PLACEHOLDER_KEY = /^(sk-\.\.\.|sk-your|your_|mock|changeme)/i;

/** True when a usable OpenAI (or OpenAI-compatible) key is configured. */
export function hasOpenAiKey(): boolean {
  const key = process.env.OPENAI_API_KEY?.trim();
  return Boolean(key && key.length >= 20 && !PLACEHOLDER_KEY.test(key));
}

export function triageModelId(): string {
  return process.env.OPENAI_TRIAGE_MODEL?.trim() || 'gpt-4o-mini';
}

export function reasoningModelId(): string {
  return process.env.OPENAI_REASONING_MODEL?.trim() || 'gpt-4o';
}

/** Name recorded on Comment.embeddingModel for vectors produced without an API key. */
export const DETERMINISTIC_EMBEDDING_MODEL = 'hash-v1';

export function embeddingModelId(): string {
  return process.env.OPENAI_EMBEDDING_MODEL?.trim() || 'text-embedding-3-small';
}

/** The model whose vectors clustering compares: the API model when a key is set, else the hash model. */
export function activeEmbeddingModel(): string {
  return hasOpenAiKey() ? embeddingModelId() : DETERMINISTIC_EMBEDDING_MODEL;
}

export function openAiBaseUrl(): string {
  return (process.env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1').replace(/\/+$/, '');
}
