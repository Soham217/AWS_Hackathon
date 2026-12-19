import { LlmProviderError } from './types';

export interface RetryOptions {
  maxRetries: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Runs `fn`; retries only LlmProviderError with retryable=true (429, 5xx, timeouts, network errors), at most
 * `maxRetries` times, with full-jitter exponential backoff. Anything else surfaces at once.
 */
export async function withRetry<T>(fn: (attempt: number) => Promise<T>, opts: RetryOptions): Promise<{ value: T; attempts: number }> {
  const { maxRetries, baseDelayMs = 500, maxDelayMs = 8000, sleep = wait, random = Math.random } = opts;
  for (let attempt = 0; ; attempt++) {
    try {
      return { value: await fn(attempt), attempts: attempt + 1 };
    } catch (err) {
      if (!(err instanceof LlmProviderError) || !err.retryable || attempt >= maxRetries) throw err;
      await sleep(random() * Math.min(maxDelayMs, baseDelayMs * 2 ** attempt));
    }
  }
}
