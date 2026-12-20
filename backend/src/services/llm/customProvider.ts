import { logger } from '../../utils/logger';
import { chatMessages, cleanText, extractJson, textMessages } from './normalise';
import type { ChatMessage } from './normalise';
import { withRetry } from './retry';
import type { RetryOptions } from './retry';
import { sanitise } from './sanitise';
import { LlmOutputError, LlmProviderError } from './types';
import type { LlmProvider, StructuredRequest, TextRequest } from './types';

export interface CustomProviderOptions {
  baseUrl: string;
  modelId: string;
  temperature: number;
  timeoutSeconds?: number;
  maxRetries?: number;
  maxTokensCap?: number;
  apiKey?: () => string | undefined;
  /** Sent as `reasoning_effort` (for example "none" so a thinking model such as Gemma 4 on Ollama answers directly). */
  reasoningEffort?: string;
  retry?: Pick<RetryOptions, 'sleep' | 'random' | 'baseDelayMs' | 'maxDelayMs'>;
}

interface ChatResult {
  text: string;
  finishReason?: string;
}

/**
 * OpenAI-compatible chat/completions provider for a self-hosted endpoint (for example llama.cpp)
 * configured via LLM_BASE_URL and LLM_MODEL_ID. No API key is required unless LLM_API_KEY is set.
 * Omits the expanded JSON Schema dump in structured prompts so compact-context servers stay fast
 * and within their context window.
 */
export function createCustomProvider(opts: CustomProviderOptions): LlmProvider {
  const base = opts.baseUrl.replace(/\/+$/, '');
  const endpoint = base.endsWith('/v1') ? `${base}/chat/completions` : `${base}/v1/chat/completions`;
  const timeoutSeconds = opts.timeoutSeconds ?? 180;
  const maxRetries = opts.maxRetries ?? 1;
  const maxTokensCap = opts.maxTokensCap ?? 512;

  async function chat(task: string, messages: ChatMessage[], req: { temperature?: number; maxTokens: number }, json: boolean): Promise<ChatResult> {
    const key = opts.apiKey?.();
    const secrets = key ? [key] : [];
    const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json' };
    if (key) headers.authorization = `Bearer ${key}`;

    const body: Record<string, unknown> = {
      model: opts.modelId,
      messages,
      temperature: req.temperature ?? opts.temperature,
      max_tokens: Math.min(req.maxTokens, maxTokensCap),
      stream: false,
    };
    if (json) body.response_format = { type: 'json_object' };
    if (opts.reasoningEffort) body.reasoning_effort = opts.reasoningEffort;
    const payload = JSON.stringify(body);
    const started = Date.now();

    const { value, attempts } = await withRetry(async () => {
      let res: Response;
      try {
        res = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: payload,
          signal: AbortSignal.timeout(timeoutSeconds * 1000),
        });
      } catch (err) {
        const e = err as Error & { cause?: { code?: string } };
        if (e.name === 'TimeoutError' || e.name === 'AbortError') {
          throw new LlmProviderError(`custom llm request timed out after ${timeoutSeconds}s`, 'custom', true);
        }
        throw new LlmProviderError(`custom llm network error: ${sanitise(e.cause?.code ?? e.message, secrets)}`, 'custom', true);
      }
      let raw: string;
      try {
        raw = await res.text();
      } catch (err) {
        const e = err as Error;
        throw new LlmProviderError(`custom llm response not received: ${sanitise(e.message, secrets)}`, 'custom', true, res.status);
      }
      if (!res.ok) {
        throw new LlmProviderError(`custom llm HTTP ${res.status}: ${sanitise(errorMessage(raw), secrets)}`, 'custom', res.status === 429 || res.status === 408 || res.status >= 500, res.status);
      }
      return parseChat(raw, secrets);
    }, { maxRetries, ...opts.retry });

    logger.info('llm call', { provider: 'custom', modelId: opts.modelId, task, attempts, ms: Date.now() - started });
    return value;
  }

  return {
    provider: 'custom',
    modelId: opts.modelId,
    async generateStructured(req: StructuredRequest) {
      const r = await chat(req.task, chatMessages(req.systemPrompt, req.userText, req.images), req, true);
      return extractJson(r.text, r.finishReason);
    },
    async generateText(req: TextRequest) {
      const r = await chat(req.task, textMessages(req), req, false);
      const text = cleanText(r.text);
      if (!text) throw new LlmOutputError(`model returned no text${r.finishReason ? ` (finish reason: ${r.finishReason})` : ''}`, 'empty');
      return text;
    },
  };
}

function errorMessage(raw: string): string {
  try {
    const j = JSON.parse(raw) as { error?: { message?: string } | string; detail?: string; message?: string };
    if (typeof j.error === 'string') return j.error;
    return j.error?.message ?? j.detail ?? j.message ?? raw;
  } catch {
    return raw;
  }
}

function parseChat(raw: string, secrets: string[]): ChatResult {
  let j: { choices?: Array<{ message?: { content?: unknown }; finish_reason?: string }> };
  try {
    j = JSON.parse(raw);
  } catch {
    throw new LlmProviderError(`custom llm returned a non-JSON response: ${sanitise(raw, secrets)}`, 'custom', false);
  }
  const choice = j.choices?.[0];
  const content = choice?.message?.content;
  let text = '';
  if (typeof content === 'string') text = content;
  else if (Array.isArray(content)) text = content.map((p: { text?: string }) => (typeof p?.text === 'string' ? p.text : '')).join('');
  return { text, finishReason: choice?.finish_reason };
}
