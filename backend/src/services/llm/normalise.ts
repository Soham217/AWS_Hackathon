import { LlmOutputError } from './types';
import type { LlmImage, StructuredRequest, TextRequest } from './types';

/**
 * Pure functions that fix the request and response shapes. The Python adapter implements the same
 * functions; backend/test/fixtures/llm-contract.json is the shared test vector for both.
 */

/** The system prompt plus the JSON Schema, the same text on every provider. */
export function structuredSystemPrompt(systemPrompt: string, jsonSchema: Record<string, unknown>): string {
  return `${systemPrompt}\n\nThe JSON object must conform to this JSON Schema:\n${JSON.stringify(jsonSchema)}`;
}

export function dataUrl(image: LlmImage): string {
  return `data:${image.mime};base64,${Buffer.from(image.bytes).toString('base64')}`;
}

export interface ChatMessage {
  role: 'system' | 'user';
  content: string | Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }>;
}

/** OpenAI-compatible messages: images first (as data URLs), then the user text. */
export function chatMessages(systemPrompt: string | undefined, userText: string, images: LlmImage[] = []): ChatMessage[] {
  const messages: ChatMessage[] = [];
  if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
  if (images.length === 0) {
    messages.push({ role: 'user', content: userText });
  } else {
    messages.push({
      role: 'user',
      content: [...images.map((i) => ({ type: 'image_url' as const, image_url: { url: dataUrl(i) } })), { type: 'text' as const, text: userText }],
    });
  }
  return messages;
}

export function structuredMessages(req: StructuredRequest): ChatMessage[] {
  return chatMessages(structuredSystemPrompt(req.systemPrompt, req.jsonSchema), req.userText, req.images);
}

export function textMessages(req: TextRequest): ChatMessage[] {
  return chatMessages(req.systemPrompt, req.userText);
}

const THINK_BLOCK = /^<think>[\s\S]*?<\/think>/i;
const FENCE = /^```(?:json)?\s*([\s\S]*?)\s*```$/i;

/** Text-level normalisation shared by both modes: drops a leading reasoning block and trims. */
export function cleanText(raw: string): string {
  return raw.replace(THINK_BLOCK, '').trim();
}

/**
 * Parses the model text as JSON. The only tolerated wrapper is one markdown code fence (and a leading
 * reasoning block). Anything else that is not JSON is an LlmOutputError: nothing is repaired or guessed.
 */
export function extractJson(raw: string, finishReason?: string): unknown {
  let body = cleanText(raw);
  if (!body) throw new LlmOutputError(`model returned no text${finishReason ? ` (finish reason: ${finishReason})` : ''}`, 'empty');
  const fence = FENCE.exec(body);
  if (fence) body = fence[1];
  try {
    return JSON.parse(body);
  } catch {
    throw new LlmOutputError('model output is not valid JSON', 'invalid_json');
  }
}
