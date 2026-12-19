import bedrock = require('@aws-sdk/client-bedrock-runtime');
import { logger } from '../../utils/logger';
import { extractJson, cleanText, structuredSystemPrompt } from './normalise';
import { sanitise } from './sanitise';
import { withRetry } from './retry';
import type { RetryOptions } from './retry';
import { LlmOutputError, LlmProviderError } from './types';
import type { ImageMime, LlmImage, LlmProvider, StructuredRequest, TextRequest } from './types';
import type { ResolvedLlmConfig } from './config';

export interface BedrockProviderOptions {
  config: NonNullable<ResolvedLlmConfig['bedrock']>;
  temperature: number;
  retry?: Pick<RetryOptions, 'sleep' | 'random' | 'baseDelayMs' | 'maxDelayMs'>;
}

const FORMAT: Record<ImageMime, 'jpeg' | 'png' | 'webp'> = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' };

const THROTTLE_NAMES = new Set([
  'ThrottlingException',
  'TooManyRequestsException',
  'ServiceUnavailableException',
  'ModelTimeoutException',
  'ModelNotReadyException',
  'InternalServerException',
  'RequestLimitExceeded',
]);

/** Amazon Bedrock Converse (the original provider). Credentials come from the default AWS chain. */
export function createBedrockProvider(opts: BedrockProviderOptions): LlmProvider {
  const { config, temperature } = opts;
  // One attempt at the SDK level: retries are ours (same policy as the nvidia provider).
  const client = new bedrock.BedrockRuntimeClient({ region: config.region, maxAttempts: 1 });

  async function converse(task: string, system: string | undefined, userText: string, images: LlmImage[], req: { temperature?: number; maxTokens: number }): Promise<{ text: string; finishReason?: string }> {
    const started = Date.now();
    const { value, attempts } = await withRetry(async () => {
      try {
        const res = await client.send(
          new bedrock.ConverseCommand({
            modelId: config.modelId,
            ...(system ? { system: [{ text: system }] } : {}),
            messages: [
              {
                role: 'user',
                content: [...images.map((i) => ({ image: { format: FORMAT[i.mime], source: { bytes: i.bytes } } })), { text: userText }],
              },
            ],
            inferenceConfig: { temperature: req.temperature ?? temperature, maxTokens: req.maxTokens },
          }),
          { abortSignal: AbortSignal.timeout(config.timeoutSeconds * 1000) },
        );
        const text = (res.output?.message?.content ?? []).map((c) => c.text ?? '').join('');
        return { text, finishReason: res.stopReason };
      } catch (err) {
        throw toProviderError(err, config.timeoutSeconds);
      }
    }, { maxRetries: config.maxRetries, ...opts.retry });
    logger.info('llm call', { provider: 'bedrock', modelId: config.modelId, task, attempts, ms: Date.now() - started });
    return value;
  }

  return {
    provider: 'bedrock',
    modelId: config.modelId,
    async generateStructured(req: StructuredRequest) {
      const r = await converse(req.task, structuredSystemPrompt(req.systemPrompt, req.jsonSchema), req.userText, req.images ?? [], req);
      return extractJson(r.text, r.finishReason);
    },
    async generateText(req: TextRequest) {
      const r = await converse(req.task, req.systemPrompt, req.userText, [], req);
      const text = cleanText(r.text);
      if (!text) throw new LlmOutputError(`model returned no text${r.finishReason ? ` (finish reason: ${r.finishReason})` : ''}`, 'empty');
      return text;
    },
  };
}

function toProviderError(err: unknown, timeoutSeconds: number): LlmProviderError {
  const e = err as Error & { $metadata?: { httpStatusCode?: number } };
  if (e.name === 'TimeoutError' || e.name === 'AbortError') {
    return new LlmProviderError(`bedrock request timed out after ${timeoutSeconds}s`, 'bedrock', true);
  }
  const status = e.$metadata?.httpStatusCode;
  const retryable = THROTTLE_NAMES.has(e.name) || status === 429 || (status !== undefined && status >= 500);
  return new LlmProviderError(`bedrock ${e.name}: ${sanitise(e.message ?? String(err))}`, 'bedrock', retryable, status);
}
