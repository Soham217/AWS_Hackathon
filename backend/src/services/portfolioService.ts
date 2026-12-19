import type { LlmProvider } from './llm';
import { LlmOutputError } from './llm';
import { AppError, describeError } from '../utils/errors';
import { logger } from '../utils/logger';
import { PORTFOLIO_JSON_SCHEMA, PORTFOLIO_JSON_SHAPE, PortfolioFormatError, validateModelPortfolio } from './portfolioSchema';
import type { Portfolio } from './portfolioSchema';

const SYSTEM_PROMPT = `You extract a structured missing child description from a parent's message (English or Hindi).
Output ONLY a single JSON object matching this exact shape (no prose, no code fence):
${PORTFOLIO_JSON_SHAPE}
Use null for anything not stated. Translate Hindi to English. Set "language" to the input language.`;

export interface PortfolioExtractor {
  extract(text: string, languageHint?: 'en' | 'hi'): Promise<Portfolio>;
}

/**
 * Extracts a Portfolio with a real model call through the provider adapter (config/detection.json `llm`).
 * Only the Parent's description text is sent: no email, no photo keys, no reference photos.
 */
export function createPortfolioExtractor(llm: LlmProvider): PortfolioExtractor {
  return {
    async extract(text, languageHint) {
      let json: unknown;
      try {
        json = await llm.generateStructured({
          task: 'portfolio-extraction',
          systemPrompt: SYSTEM_PROMPT,
          userText: languageHint ? `(The Parent chose language: ${languageHint}; this may be wrong.)\n${text}` : text,
          jsonSchema: PORTFOLIO_JSON_SCHEMA,
          maxTokens: 1000,
        });
      } catch (err) {
        // Surface the real (sanitised) provider error; never substitute a made-up Portfolio.
        logger.error('model call failed', { provider: llm.provider, modelId: llm.modelId, error: describeError(err) });
        if (err instanceof LlmOutputError) throw new AppError(502, 'portfolio_invalid_output', err.message);
        throw new AppError(502, 'portfolio_extraction_failed', `Portfolio extraction failed: ${describeError(err)}`);
      }

      try {
        return validateModelPortfolio(json, text);
      } catch (err) {
        if (err instanceof PortfolioFormatError) {
          logger.error('portfolio output invalid', { error: err.message });
          throw new AppError(502, 'portfolio_invalid_output', err.message);
        }
        throw err;
      }
    },
  };
}
