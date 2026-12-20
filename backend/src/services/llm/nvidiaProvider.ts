import { logger } from '../../utils/logger';
import { extractJson, cleanText, structuredMessages, textMessages } from './normalise';
import type { ChatMessage } from './normalise';
import { sanitise } from './sanitise';
import { withRetry } from './retry';
import type { RetryOptions } from './retry';
import { LlmConfigError, LlmOutputError, LlmProviderError } from './types';
import type { LlmProvider, LlmProviderName, StructuredRequest, TextRequest } from './types';
import type { ResolvedLlmConfig } from './config';

export interface NvidiaProviderOptions {
  /** The nvidia block, or the structurally compatible openrouter block. */
  config: NonNullable<ResolvedLlmConfig['nvidia']>;
  temperature: number;
  /** Called on every request, so a key set later is found. Returns undefined when there is none. */
  apiKey: () => string | undefined;
  /** Test hooks for the backoff only (the HTTP call is always real). */
  retry?: Pick<RetryOptions, 'sleep' | 'random' | 'baseDelayMs' | 'maxDelayMs'>;
  /** Defaults to nvidia. OpenRouter reuses this transport with its own name and key. */
  providerName?: LlmProviderName;
  keyName?: string;
  keyHint?: string;
  /** Sent as the OpenRouter `reasoning` body field (reasoning models otherwise return no answer). */
  reasoning?: { enabled?: boolean; effort?: string };
}

interface ChatResult {
  text: string;
  finishReason?: string;
}

/** OpenAI-compatible chat/completions (NVIDIA-hosted and OpenRouter APIs). Images travel as data URLs. */
export function createNvidiaProvider(opts: NvidiaProviderOptions): LlmProvider {
  const { config, temperature } = opts;
  const providerName = opts.providerName ?? 'nvidia';
  const keyName = opts.keyName ?? 'NVIDIA_API_KEY';
  const keyHint = opts.keyHint ?? '.secrets/nvidia.env';
  const url = `${config.baseUrl.replace(/\/+$/, '')}/chat/completions`;

  async function chat(task: string, messages: ChatMessage[], req: { temperature?: number; maxTokens: number }, json: boolean): Promise<ChatResult> {
    const key = opts.apiKey();
    if (!key) {
      throw new LlmConfigError(`${keyName} is not set. Set the environment variable (local development may use ${keyHint}).`);
    }
    const body: Record<string, unknown> = {
      model: config.modelId,
      messages,
      temperature: req.temperature ?? temperature,
      max_tokens: Math.max(req.maxTokens, config.minOutputTokens ?? 0),
    };
    if (json && config.jsonMode) body.response_format = { type: 'json_object' };
    if (config.enableThinking === false) body.chat_template_kwargs = { enable_thinking: false };
    if (opts.reasoning) body.reasoning = opts.reasoning;
    const payload = JSON.stringify(body);
    const started = Date.now();

    const { value, attempts } = await withRetry(async () => {
      let res: Response;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'application/json' },
          body: payload,
          signal: AbortSignal.timeout(config.timeoutSeconds * 1000),
        });
      } catch (err) {
        const e = err as Error & { cause?: { code?: string } };
        if (e.name === 'TimeoutError' || e.name === 'AbortError') {
          throw new LlmProviderError(`${providerName} request timed out after ${config.timeoutSeconds}s`, providerName, true);
        }
        throw new LlmProviderError(`${providerName} network error: ${sanitise(e.cause?.code ?? e.message, [key])}`, providerName, true);
      }
      let raw: string;
      try {
        raw = await res.text();
      } catch (err) {
        const e = err as Error;
        throw new LlmProviderError(`${providerName} response not received: ${sanitise(e.message, [key])}`, providerName, true, res.status);
      }
      if (!res.ok) {
        throw new LlmProviderError(`${providerName} HTTP ${res.status}: ${sanitise(errorMessage(raw), [key])}`, providerName, res.status === 429 || res.status === 408 || res.status >= 500, res.status);
      }
      return parseChat(raw, key, providerName);
    }, { maxRetries: config.maxRetries, ...opts.retry });

    logger.info('llm call', { provider: providerName, modelId: config.modelId, task, attempts, ms: Date.now() - started });
    return value;
  }

  return {
    provider: providerName,
    modelId: config.modelId,
    async generateStructured(req: StructuredRequest) {
      const r = await chat(req.task, structuredMessages(req), req, true);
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
    const j = JSON.parse(raw) as { error?: { message?: string } | string; detail?: string; title?: string; message?: string };
    if (typeof j.error === 'string') return j.error;
    return j.error?.message ?? j.detail ?? j.message ?? j.title ?? raw;
  } catch {
    return raw;
  }
}

function parseChat(raw: string, key: string, providerName: LlmProviderName = 'nvidia'): ChatResult {
  let j: { choices?: Array<{ message?: { content?: unknown }; finish_reason?: string }> };
  try {
    j = JSON.parse(raw);
  } catch {
    throw new LlmProviderError(`${providerName} returned a non-JSON response: ${sanitise(raw, [key])}`, providerName, false);
  }
  const choice = j.choices?.[0];
  const content = choice?.message?.content;
  let text = '';
  if (typeof content === 'string') text = content;
  else if (Array.isArray(content)) text = content.map((p: { text?: string }) => (typeof p?.text === 'string' ? p.text : '')).join('');
  return { text, finishReason: choice?.finish_reason };
}
