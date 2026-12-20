import zod = require('zod');
import type { LlmProviderName } from './types';

const { z } = zod;

const common = {
  modelId: z.string().min(1),
  timeoutSeconds: z.number().positive().default(60),
  maxRetries: z.number().int().min(0).max(10).default(2),
};

/** `llm.nvidia`: an OpenAI-compatible chat/completions endpoint (NVIDIA-hosted API). */
export const nvidiaBlockSchema = z
  .object({
    ...common,
    baseUrl: z.string().url().default('https://integrate.api.nvidia.com/v1'),
    /** Ask for `response_format: json_object` on structured calls. */
    jsonMode: z.boolean().default(true),
    /** false sends chat_template_kwargs.enable_thinking=false (reasoning models). Omit to use the model default. */
    enableThinking: z.boolean().optional(),
    /** Floor for max_tokens: reasoning models spend part of the budget on thinking. */
    minOutputTokens: z.number().int().positive().optional(),
  })
  .strict();

/** `llm.bedrock`: Amazon Bedrock Converse. `modelId` falls back to the deprecated top-level `bedrock.modelId`. */
export const bedrockBlockSchema = z
  .object({
    modelId: z.string().min(1).optional(),
    region: z.string().min(1).default('us-east-1'),
    timeoutSeconds: common.timeoutSeconds,
    maxRetries: common.maxRetries,
  })
  .strict();

/** `llm.openrouter`: an OpenAI-compatible chat/completions endpoint (OpenRouter). */
export const openrouterBlockSchema = z
  .object({
    ...common,
    baseUrl: z.string().url().default('https://openrouter.ai/api/v1'),
    /** Ask for `response_format: json_object` on structured calls. Off by default: not every free model supports it. */
    jsonMode: z.boolean().default(false),
    /**
     * Reasoning models otherwise spend the whole token budget thinking (finish_reason "length", no answer).
     * "off" sends reasoning: { enabled: false }; low/medium/high send reasoning: { effort }.
     */
    reasoningEffort: z.enum(['off', 'low', 'medium', 'high']).optional(),
  })
  .strict();

/** `llm.local`: the worker's in-process vision-language model (torch/transformers). The backend cannot run it. */
export const localBlockSchema = z
  .object({
    modelId: z.string().min(1),
  })
  .strict();

export const llmSchema = z
  .object({
    provider: z.enum(['nvidia', 'bedrock', 'openrouter', 'local']),
    /** Defaults to the deprecated `bedrock.temperature`, then 0. */
    temperature: z.number().min(0).max(1).optional(),
    nvidia: nvidiaBlockSchema.optional(),
    bedrock: bedrockBlockSchema.optional(),
    openrouter: openrouterBlockSchema.optional(),
    local: localBlockSchema.optional(),
  })
  .strict();

/** The deprecated top-level `bedrock` key. Still read: it is the alias for llm.bedrock.modelId and llm.temperature. */
export const legacyBedrockSchema = z.object({ modelId: z.string().min(1), temperature: z.number().min(0).max(1) });

export type LlmSection = zod.infer<typeof llmSchema>;
export type LegacyBedrock = zod.infer<typeof legacyBedrockSchema>;

export interface ResolvedLlmConfig {
  provider: LlmProviderName;
  temperature: number;
  nvidia?: zod.infer<typeof nvidiaBlockSchema>;
  bedrock?: { modelId: string; region: string; timeoutSeconds: number; maxRetries: number };
  openrouter?: zod.infer<typeof openrouterBlockSchema>;
  /** Worker-only in-process vision model; the backend reports its model id but cannot run it. */
  local?: zod.infer<typeof localBlockSchema>;
  /** Model id of the selected provider. */
  modelId: string;
}

/**
 * Picks the provider and applies the compatibility rules. Throws Error with a clear message:
 * - no `llm` section: the old config, so Bedrock with `bedrock.modelId` and `bedrock.temperature`;
 * - the selected provider needs its block;
 * - a deprecated key and its replacement must not disagree.
 */
export function resolveLlmConfig(input: { llm?: LlmSection; bedrock?: LegacyBedrock }): ResolvedLlmConfig {
  const { llm, bedrock: legacy } = input;
  if (!llm) {
    if (!legacy) throw new Error('config needs an "llm" section (or the deprecated "bedrock" section)');
    return {
      provider: 'bedrock',
      temperature: legacy.temperature,
      bedrock: { modelId: legacy.modelId, region: 'us-east-1', timeoutSeconds: 60, maxRetries: 2 },
      modelId: legacy.modelId,
    };
  }
  if (legacy && llm.temperature !== undefined && llm.temperature !== legacy.temperature) {
    throw new Error('llm.temperature and the deprecated bedrock.temperature differ: remove bedrock.temperature');
  }
  if (legacy && llm.bedrock?.modelId && llm.bedrock.modelId !== legacy.modelId) {
    throw new Error('llm.bedrock.modelId and the deprecated bedrock.modelId differ: remove bedrock.modelId');
  }
  const temperature = llm.temperature ?? legacy?.temperature ?? 0;
  const bedrockModel = llm.bedrock?.modelId ?? legacy?.modelId;
  const bedrock = bedrockModel
    ? {
        modelId: bedrockModel,
        region: llm.bedrock?.region ?? 'us-east-1',
        timeoutSeconds: llm.bedrock?.timeoutSeconds ?? 60,
        maxRetries: llm.bedrock?.maxRetries ?? 2,
      }
    : undefined;
  if (llm.provider === 'local') {
    if (!llm.local) throw new Error('llm.provider is "local" but the llm.local block is missing');
    return { provider: 'local', temperature, nvidia: llm.nvidia, bedrock, local: llm.local, modelId: llm.local.modelId };
  }
  if (llm.provider === 'nvidia') {
    if (!llm.nvidia) throw new Error('llm.provider is "nvidia" but the llm.nvidia block is missing');
    return { provider: 'nvidia', temperature, nvidia: llm.nvidia, bedrock, modelId: llm.nvidia.modelId };
  }
  if (llm.provider === 'openrouter') {
    if (!llm.openrouter) throw new Error('llm.provider is "openrouter" but the llm.openrouter block is missing');
    return {
      provider: 'openrouter',
      temperature,
      nvidia: llm.nvidia,
      bedrock,
      openrouter: llm.openrouter,
      modelId: llm.openrouter.modelId,
    };
  }
  if (!bedrock) throw new Error('llm.provider is "bedrock" but there is no llm.bedrock.modelId (or deprecated bedrock.modelId)');
  return { provider: 'bedrock', temperature, nvidia: llm.nvidia, bedrock, modelId: bedrock.modelId };
}
