import fs = require('fs');
import os = require('os');
import path = require('path');
import { describe, expect, it } from 'vitest';
import { loadNvidiaApiKey } from '../../src/services/llm/apiKey';
import { resolveLlmConfig } from '../../src/services/llm/config';
import { createLlmProvider } from '../../src/services/llm';
import { withRetry } from '../../src/services/llm/retry';
import { LlmProviderError } from '../../src/services/llm/types';
import { parseDetectionConfig } from '../../src/utils/config';

const shipped = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', '..', '..', 'config', 'detection.json'), 'utf8'));
const clone = () => structuredClone(shipped);

describe('provider selection from config/detection.json', () => {
  it('the shipped config selects bedrock with its model id', () => {
    const r = resolveLlmConfig(parseDetectionConfig(shipped));
    expect(r.provider).toBe('bedrock');
    expect(r.modelId).toBe('us.amazon.nova-2-lite-v1:0');
    expect(createLlmProvider(parseDetectionConfig(shipped))).toMatchObject({ provider: 'bedrock', modelId: 'us.amazon.nova-2-lite-v1:0' });
  });

  it('changing only llm.provider to nvidia selects the NVIDIA-hosted model', () => {
    const d = clone();
    d.llm.provider = 'nvidia';
    d.llm.nvidia = {
      modelId: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
      baseUrl: 'https://integrate.api.nvidia.com/v1',
      timeoutSeconds: 60,
      maxRetries: 2,
      jsonMode: true,
      enableThinking: false,
    };
    const parsed = parseDetectionConfig(d);
    const r = resolveLlmConfig(parsed);
    expect(r).toMatchObject({ provider: 'nvidia', modelId: d.llm.nvidia.modelId });
    expect(createLlmProvider(parsed)).toMatchObject({ provider: 'nvidia', modelId: d.llm.nvidia.modelId });
  });

  it('changing only llm.provider to bedrock selects Bedrock with the Nova 2 Lite model id', () => {
    const d = clone();
    d.llm.provider = 'bedrock';
    const parsed = parseDetectionConfig(d);
    const r = resolveLlmConfig(parsed);
    expect(r).toMatchObject({ provider: 'bedrock', modelId: 'us.amazon.nova-2-lite-v1:0' });
    expect(r.bedrock?.region).toBe('us-east-1');
    expect(createLlmProvider(parsed)).toMatchObject({ provider: 'bedrock', modelId: 'us.amazon.nova-2-lite-v1:0' });
  });

  it('an unknown provider fails at config parse time (startup), naming the key', () => {
    const d = clone();
    d.llm.provider = 'openai';
    expect(() => parseDetectionConfig(d)).toThrow(/llm\.provider/);
  });

  it('a selected provider without its block fails at startup', () => {
    const d = clone();
    d.llm.provider = 'nvidia';
    delete d.llm.nvidia;
    expect(() => parseDetectionConfig(d)).toThrow(/llm\.nvidia block is missing/);
  });

  it('an old config without an llm section still works and means Bedrock (deprecated bedrock keys)', () => {
    const d = clone();
    delete d.llm;
    const r = resolveLlmConfig(parseDetectionConfig(d));
    expect(r).toMatchObject({ provider: 'bedrock', modelId: shipped.bedrock.modelId, temperature: shipped.bedrock.temperature });
  });

  it('the deprecated bedrock.modelId fills llm.bedrock.modelId when that is omitted', () => {
    const d = clone();
    delete d.llm.bedrock.modelId;
    d.llm.provider = 'bedrock';
    expect(resolveLlmConfig(parseDetectionConfig(d)).modelId).toBe(shipped.bedrock.modelId);
  });

  it('a deprecated key that disagrees with its replacement is rejected', () => {
    const a = clone();
    a.llm.bedrock.modelId = 'some.other-model';
    expect(() => parseDetectionConfig(a)).toThrow(/deprecated bedrock\.modelId/);
    const b = clone();
    b.llm.temperature = 0.5;
    expect(() => parseDetectionConfig(b)).toThrow(/deprecated bedrock\.temperature/);
  });

  it('config with neither llm nor bedrock is rejected', () => {
    const d = clone();
    delete d.llm;
    delete d.bedrock;
    expect(() => parseDetectionConfig(d)).toThrow(/llm/);
  });
});

describe('NVIDIA API key loading', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'safehaven-key-'));
  const file = path.join(dir, 'nvidia.env');
  fs.writeFileSync(file, 'OTHER=1\nNVIDIA_API_KEY=file-key-value-123\n');

  it('the environment variable wins over the file', () => {
    expect(loadNvidiaApiKey({ NVIDIA_API_KEY: 'env-key-value-123' }, file)).toBe('env-key-value-123');
  });

  it('local development falls back to the gitignored file', () => {
    expect(loadNvidiaApiKey({}, file)).toBe('file-key-value-123');
  });

  it('in the deployed container (NODE_ENV=production or ECS) the file is never read', () => {
    expect(loadNvidiaApiKey({ NODE_ENV: 'production' }, file)).toBeUndefined();
    expect(loadNvidiaApiKey({ ECS_CONTAINER_METADATA_URI_V4: 'http://169.254.170.2/v4/x' }, file)).toBeUndefined();
    expect(loadNvidiaApiKey({ NODE_ENV: 'production', NVIDIA_API_KEY: 'env-key-value-123' }, file)).toBe('env-key-value-123');
  });

  it('returns undefined when there is no key anywhere', () => {
    expect(loadNvidiaApiKey({}, path.join(dir, 'missing.env'))).toBeUndefined();
  });
});

describe('retry policy', () => {
  const noWait = { sleep: async () => undefined, random: () => 0.5 };
  const err = (status: number, retryable: boolean) => new LlmProviderError(`HTTP ${status}`, 'nvidia', retryable, status);

  it('retries retryable errors up to maxRetries, then surfaces the last one', async () => {
    let calls = 0;
    await expect(
      withRetry(async () => {
        calls++;
        throw err(503, true);
      }, { maxRetries: 2, ...noWait }),
    ).rejects.toThrow(/HTTP 503/);
    expect(calls).toBe(3);
  });

  it('does not retry non-retryable errors (400, 401, 404)', async () => {
    let calls = 0;
    await expect(
      withRetry(async () => {
        calls++;
        throw err(401, false);
      }, { maxRetries: 5, ...noWait }),
    ).rejects.toThrow(/HTTP 401/);
    expect(calls).toBe(1);
  });

  it('returns the value and the attempt count after a transient failure', async () => {
    const r = await withRetry(async (attempt) => {
      if (attempt < 2) throw err(429, true);
      return 'ok';
    }, { maxRetries: 4, ...noWait });
    expect(r).toEqual({ value: 'ok', attempts: 3 });
  });
});
