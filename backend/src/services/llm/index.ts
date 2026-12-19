import { logger } from '../../utils/logger';
import { loadNvidiaApiKey } from './apiKey';
import { createBedrockProvider } from './bedrockProvider';
import { resolveLlmConfig } from './config';
import type { LegacyBedrock, LlmSection } from './config';
import { createNvidiaProvider } from './nvidiaProvider';
import { LlmConfigError } from './types';
import type { LlmProvider } from './types';

export * from './types';
export { extractJson, structuredSystemPrompt, structuredMessages, textMessages } from './normalise';
export { sanitise } from './sanitise';
export { loadNvidiaApiKey } from './apiKey';
export { resolveLlmConfig } from './config';
export { createNvidiaProvider } from './nvidiaProvider';
export { createBedrockProvider } from './bedrockProvider';

/**
 * Builds the provider chosen by config/detection.json `llm.provider`. Unknown providers and missing blocks
 * are rejected earlier, when the config is parsed, so the process never starts with a bad selection.
 */
export function createLlmProvider(detection: { llm?: LlmSection; bedrock?: LegacyBedrock }): LlmProvider {
  const resolved = resolveLlmConfig(detection);
  if (resolved.provider === 'nvidia') {
    if (!resolved.nvidia) throw new LlmConfigError('llm.nvidia is missing');
    if (!loadNvidiaApiKey()) {
      logger.warn('NVIDIA_API_KEY is not available: model calls will fail until it is set', { provider: 'nvidia' });
    }
    return createNvidiaProvider({ config: resolved.nvidia, temperature: resolved.temperature, apiKey: () => loadNvidiaApiKey() });
  }
  if (!resolved.bedrock) throw new LlmConfigError('llm.bedrock is missing');
  return createBedrockProvider({ config: resolved.bedrock, temperature: resolved.temperature });
}
