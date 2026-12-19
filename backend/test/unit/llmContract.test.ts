import fs = require('fs');
import path = require('path');
import { describe, expect, it } from 'vitest';
import { chatMessages, extractJson, structuredSystemPrompt } from '../../src/services/llm/normalise';
import { sanitise } from '../../src/services/llm/sanitise';
import { LlmOutputError } from '../../src/services/llm/types';
import type { ImageMime } from '../../src/services/llm/types';

/**
 * Cross-language contract: the same vectors are read by worker/tests/test_llm_contract.py. Both adapters must
 * turn the same request shape into the same normalised output. No provider is involved or mocked.
 */
const contract = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'fixtures', 'llm-contract.json'), 'utf8'));

interface PromptCase { name: string; systemPrompt: string; jsonSchema: Record<string, unknown>; expected: string }
interface MessageCase { name: string; systemPrompt: string | null; userText: string; images: Array<{ base64: string; mime: ImageMime }>; expected: unknown }
interface JsonCase { name: string; raw: string; finishReason?: string; expected?: unknown; expectedError?: string }
interface SanitiseCase { name: string; message: string; secrets: string[]; expected: string }
describe('adapter contract vectors (TypeScript side)', () => {
  it.each(contract.structuredSystemPrompt as PromptCase[])('structuredSystemPrompt: $name', (c) => {
    expect(structuredSystemPrompt(c.systemPrompt, c.jsonSchema)).toBe(c.expected);
  });

  it.each(contract.chatMessages as MessageCase[])('chatMessages: $name', (c) => {
    const images = c.images.map((i) => ({ bytes: Buffer.from(i.base64, 'base64'), mime: i.mime }));
    expect(chatMessages(c.systemPrompt ?? undefined, c.userText, images)).toEqual(c.expected);
  });

  it.each(contract.extractJson as JsonCase[])('extractJson: $name', (c) => {
    if (c.expectedError) {
      let caught: unknown;
      try {
        extractJson(c.raw, c.finishReason);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(LlmOutputError);
      expect((caught as LlmOutputError).kind).toBe(c.expectedError);
    } else {
      expect(extractJson(c.raw, c.finishReason)).toEqual(c.expected);
    }
  });

  it.each(contract.sanitise as SanitiseCase[])('sanitise: $name', (c) => {
    expect(sanitise(c.message, c.secrets)).toBe(c.expected);
  });
});
