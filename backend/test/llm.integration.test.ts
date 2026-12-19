import fs = require('fs');
import path = require('path');
import { describe, expect, it } from 'vitest';
import { loadNvidiaApiKey } from '../src/services/llm/apiKey';
import { createNvidiaProvider } from '../src/services/llm/nvidiaProvider';
import { resolveLlmConfig } from '../src/services/llm/config';
import { LlmProviderError } from '../src/services/llm/types';
import { PORTFOLIO_JSON_SCHEMA, PORTFOLIO_JSON_SHAPE, validateModelPortfolio } from '../src/services/portfolioSchema';
import { config } from './helpers';

/**
 * Real calls to the NVIDIA-hosted API through the adapter. They run when NVIDIA_API_KEY (or, for local
 * development, .secrets/nvidia.env) is available and skip with a clear message otherwise. Nothing is mocked.
 */
const KEY = loadNvidiaApiKey();
const HINDI = '\u0932\u093e\u0932 \u091c\u0948\u0915\u0947\u091f \u0914\u0930 \u0928\u0940\u0932\u093e \u092c\u0948\u0917 \u0935\u093e\u0932\u093e \u091b\u0939 \u0938\u093e\u0932 \u0915\u093e \u0932\u0921\u093c\u0915\u093e';
const PHOTO_URL = 'https://commons.wikimedia.org/wiki/Special:FilePath/Boy-in-brown-hoodie-carrying-red-backpack-while-walking-on-207697.jpg?width=640';
const PHOTO_PATH = path.resolve(__dirname, '..', '..', 'tmp', 'verify-llm-photo.jpg'); // gitignored; CC0 photo, not committed

const resolved = resolveLlmConfig(config.detection);
const nvidiaBlock = resolved.nvidia ?? (() => { throw new Error('config has no llm.nvidia block'); })();
const provider = createNvidiaProvider({ config: nvidiaBlock, temperature: 0, apiKey: () => KEY });

const SCORE_SCHEMA = { type: 'object', required: ['score', 'attributes', 'reasoning'] };
const SCORE_PROMPT =
  'You compare the person in the photo with a description. Output ONLY one JSON object: {"score": integer 0-100, "attributes": [{"name","expected","observed","match": true|false|"unknown"}], "reasoning": string}. "match" is true only when clearly visible, false when clearly contradicted, "unknown" when it cannot be judged.';

async function photo(): Promise<Buffer> {
  if (!fs.existsSync(PHOTO_PATH)) {
    const res = await fetch(PHOTO_URL, { headers: { 'user-agent': 'SafeHavenAerialHackathon/1.0 (test fixture download)' } });
    if (!res.ok) throw new Error(`cannot download the CC0 test photo: HTTP ${res.status}`);
    fs.mkdirSync(path.dirname(PHOTO_PATH), { recursive: true });
    fs.writeFileSync(PHOTO_PATH, Buffer.from(await res.arrayBuffer()));
  }
  return fs.readFileSync(PHOTO_PATH);
}

describe.skipIf(!KEY)('NVIDIA provider, real calls', () => {
  it('text JSON task: Hindi description becomes a valid Portfolio', async () => {
    const json = await provider.generateStructured({
      task: 'it-portfolio-hi',
      systemPrompt: `You extract a structured description of a missing child from a Parent's message, written in English or Hindi.\nOutput ONLY one JSON object matching this shape:\n${PORTFOLIO_JSON_SHAPE}\nWrite values in English. Use null for anything not stated. Never guess.`,
      userText: HINDI,
      jsonSchema: PORTFOLIO_JSON_SCHEMA,
      maxTokens: 1000,
    });
    const p = validateModelPortfolio(json, HINDI);
    expect(p.language).toBe('hi');
    expect(p.jacketColour?.toLowerCase()).toContain('red');
    expect(p.backpack.colour?.toLowerCase()).toContain('blue');
  });

  it('plain text task returns text', async () => {
    const text = await provider.generateText({ task: 'it-text', userText: 'Reply with the single word: ready', maxTokens: 50 });
    expect(text.toLowerCase()).toContain('ready');
  });

  it('image JSON task: a real photo is judged against a description', async (ctx) => {
    const bytes = await photo();
    let json: { score: number; attributes: Array<{ name: string; match: unknown }> };
    try {
      json = (await provider.generateStructured({
        task: 'it-image',
        systemPrompt: SCORE_PROMPT,
        userText: 'Description (JSON): {"jacketColour":"brown","backpack":{"present":true,"colour":"red"}}',
        images: [{ bytes, mime: 'image/jpeg' }],
        jsonSchema: SCORE_SCHEMA,
        maxTokens: 1200,
      })) as typeof json;
    } catch (err) {
      // The provider's own image safety screening service has been down for hours at a time. Report it, do not fake a pass.
      if (err instanceof LlmProviderError && err.status === 503 && /content safety screening/i.test(err.message)) {
        console.log(`SKIPPED (provider outage): ${err.message}`);
        ctx.skip(`provider image screening unavailable: ${err.message}`);
        return;
      }
      throw err;
    }
    expect(typeof json.score).toBe('number');
    expect(json.score).toBeGreaterThanOrEqual(60); // brown hoodie and red backpack are in the photo
    expect(json.attributes.length).toBeGreaterThan(0);
  });
});

describe.skipIf(!KEY)('error paths never contain the API key (real provider errors)', () => {
  const mustNotLeak = (err: unknown) => {
    const text = `${(err as Error).name}: ${(err as Error).message}`;
    expect(text).not.toContain(KEY as string);
    expect(text).not.toMatch(/nvapi-[A-Za-z0-9_-]{10,}/);
    expect(text).not.toMatch(/Bearer\s+[A-Za-z0-9]/);
    expect(text).not.toMatch(/data:image/);
  };

  it('unknown model (real 4xx from the provider)', async () => {
    const p = createNvidiaProvider({ config: { ...nvidiaBlock, modelId: 'nvidia/does-not-exist-model', maxRetries: 0 }, temperature: 0, apiKey: () => KEY });
    const err = await p.generateText({ task: 'it-bad-model', userText: 'hi', maxTokens: 5 }).catch((e) => e);
    expect(err).toBeInstanceOf(LlmProviderError);
    expect((err as LlmProviderError).status).toBeGreaterThanOrEqual(400);
    mustNotLeak(err);
  });

  it('a rejected key (real 401/403) does not echo the key it was given', async () => {
    const wrong = 'nvapi-THIS-IS-NOT-A-REAL-KEY-0123456789';
    const p = createNvidiaProvider({ config: { ...nvidiaBlock, maxRetries: 0 }, temperature: 0, apiKey: () => wrong });
    const err = await p.generateText({ task: 'it-bad-key', userText: 'hi', maxTokens: 5 }).catch((e) => e);
    expect(err).toBeInstanceOf(LlmProviderError);
    expect(`${(err as Error).message}`).not.toContain(wrong);
    expect(`${(err as Error).message}`).not.toMatch(/nvapi-/);
    mustNotLeak(err);
  });

  it('an unreachable endpoint (network error) does not leak the key', async () => {
    const p = createNvidiaProvider({ config: { ...nvidiaBlock, baseUrl: 'http://127.0.0.1:9/v1', maxRetries: 0 }, temperature: 0, apiKey: () => KEY });
    const err = await p.generateText({ task: 'it-down', userText: 'hi', maxTokens: 5 }).catch((e) => e);
    expect(err).toBeInstanceOf(LlmProviderError);
    expect((err as LlmProviderError).retryable).toBe(true);
    mustNotLeak(err);
  });

  it('a timeout does not leak the key', async () => {
    const p = createNvidiaProvider({ config: { ...nvidiaBlock, timeoutSeconds: 0.001, maxRetries: 0 }, temperature: 0, apiKey: () => KEY });
    const err = await p.generateText({ task: 'it-timeout', userText: 'hi', maxTokens: 5 }).catch((e) => e);
    expect(err).toBeInstanceOf(LlmProviderError);
    expect((err as Error).message).toMatch(/timed out|network/);
    mustNotLeak(err);
  });
});

describe('without a key', () => {
  it('fails at call time with a clear configuration error that names the variable, not the key', async () => {
    const p = createNvidiaProvider({ config: nvidiaBlock, temperature: 0, apiKey: () => undefined });
    await expect(p.generateText({ task: 'no-key', userText: 'hi', maxTokens: 5 })).rejects.toThrow(/NVIDIA_API_KEY is not set/);
  });
});
