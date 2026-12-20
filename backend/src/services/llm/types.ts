/**
 * Model provider adapter (ADR 0004). One narrow interface used by the backend and (re-implemented with the
 * same semantics) by the worker. The adapter only transports: it never validates the content of the JSON and
 * never invents or repairs values. Contract: backend/README.md, section "Model provider adapter".
 */

export type LlmProviderName = 'nvidia' | 'bedrock' | 'custom' | 'openrouter' | 'local';

export const IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type ImageMime = (typeof IMAGE_MIMES)[number];

export interface LlmImage {
  bytes: Uint8Array;
  mime: ImageMime;
}

export interface StructuredRequest {
  /** Short label for logs and errors, for example "portfolio-extraction". Never sent to the model. */
  task: string;
  systemPrompt: string;
  userText: string;
  images?: LlmImage[];
  /** JSON Schema of the expected object. Sent to the model inside the system prompt on every provider. */
  jsonSchema: Record<string, unknown>;
  /** Defaults to the configured `llm.temperature`. */
  temperature?: number;
  maxTokens: number;
}

export interface TextRequest {
  task: string;
  systemPrompt?: string;
  userText: string;
  temperature?: number;
  maxTokens: number;
}

export interface LlmInfo {
  provider: LlmProviderName;
  modelId: string;
}

export interface LlmProvider extends LlmInfo {
  /** Returns the parsed JSON value the model produced. The caller validates it strictly. */
  generateStructured(req: StructuredRequest): Promise<unknown>;
  /** Returns the plain text the model produced (trimmed). The caller validates it. */
  generateText(req: TextRequest): Promise<string>;
}

/** Wrong or missing configuration (unknown provider, missing API key). Never retried. */
export class LlmConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlmConfigError';
  }
}

/** The provider call failed (HTTP error, throttling, timeout, network). The message is sanitised. */
export class LlmProviderError extends Error {
  constructor(
    message: string,
    public readonly provider: LlmProviderName,
    public readonly retryable: boolean,
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'LlmProviderError';
  }
}

/** The provider answered but returned no usable text or text that is not JSON. The message is sanitised. */
export class LlmOutputError extends Error {
  constructor(
    message: string,
    public readonly kind: 'empty' | 'invalid_json',
  ) {
    super(message);
    this.name = 'LlmOutputError';
  }
}
