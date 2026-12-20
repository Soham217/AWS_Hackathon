import { logger } from '../../utils/logger';
import { loadNvidiaApiKey, loadOpenRouterApiKey } from './apiKey';
import { createBedrockProvider } from './bedrockProvider';
import { resolveLlmConfig } from './config';
import type { LegacyBedrock, LlmSection } from './config';
import { createCustomProvider } from './customProvider';
import { createNvidiaProvider } from './nvidiaProvider';
import { LlmConfigError } from './types';
import type { LlmProvider } from './types';

export * from './types';
export { extractJson, structuredSystemPrompt, structuredMessages, textMessages } from './normalise';
export { sanitise } from './sanitise';
export { loadNvidiaApiKey, loadOpenRouterApiKey } from './apiKey';
export { resolveLlmConfig } from './config';
export { createCustomProvider } from './customProvider';
export { createNvidiaProvider } from './nvidiaProvider';
export { createBedrockProvider } from './bedrockProvider';

/**
 * Uses the self-hosted OpenAI-compatible endpoint when LLM_BASE_URL is set (for example from backend/.env).
 * Otherwise builds the provider chosen by config/detection.json `llm.provider`.
 */
export function createLlmProvider(detection: { llm?: LlmSection; bedrock?: LegacyBedrock }): LlmProvider {
  const resolved = resolveLlmConfig(detection);
  const customBaseUrl = process.env.LLM_BASE_URL?.trim();
  if (customBaseUrl) {
    return createCustomProvider({
      baseUrl: customBaseUrl,
      modelId: process.env.LLM_MODEL_ID?.trim() || resolved.modelId,
      temperature: resolved.temperature,
      apiKey: () => process.env.LLM_API_KEY?.trim() || undefined,
      reasoningEffort: process.env.LLM_REASONING_EFFORT?.trim() || undefined,
    });
  }
  if (resolved.provider === 'local') {
    throw new LlmConfigError(
      'llm.provider "local" runs in the Python worker only. The backend needs LLM_BASE_URL (self-hosted endpoint) or a hosted provider.',
    );
  }
  if (resolved.provider === 'nvidia') {
    if (!resolved.nvidia) throw new LlmConfigError('llm.nvidia is missing');
    if (!loadNvidiaApiKey()) {
      logger.warn('NVIDIA_API_KEY is not available: model calls will fail until it is set', { provider: 'nvidia' });
    }
    return createNvidiaProvider({ config: resolved.nvidia, temperature: resolved.temperature, apiKey: () => loadNvidiaApiKey() });
  }
  if (resolved.provider === 'openrouter') {
    if (!resolved.openrouter) throw new LlmConfigError('llm.openrouter is missing');
    if (!loadOpenRouterApiKey()) {
      logger.warn('OPENROUTER_API_KEY is not available: model calls will fail until it is set', { provider: 'openrouter' });
    }
    const effort = resolved.openrouter.reasoningEffort;
    return createNvidiaProvider({
      config: resolved.openrouter,
      temperature: resolved.temperature,
      apiKey: () => loadOpenRouterApiKey(),
      providerName: 'openrouter',
      keyName: 'OPENROUTER_API_KEY',
      keyHint: '.secrets/.env',
      reasoning: effort === 'off' ? { enabled: false } : effort ? { effort } : undefined,
    });
  }
  if (!resolved.bedrock) throw new LlmConfigError('llm.bedrock is missing');
  return createBedrockProvider({ config: resolved.bedrock, temperature: resolved.temperature });
}
