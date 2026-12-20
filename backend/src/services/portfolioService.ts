import type { LlmProvider } from './llm';
import { describeError } from '../utils/errors';
import { logger } from '../utils/logger';
import { PORTFOLIO_JSON_SCHEMA, PORTFOLIO_JSON_SHAPE, PortfolioFormatError, validateModelPortfolio } from './portfolioSchema';
import type { Portfolio } from './portfolioSchema';
import { ruleBasedPortfolio } from './portfolioRules';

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
        // No model reachable (Bedrock blocked, no hosted key, worker-only local provider): read the
        // Parent's own words deterministically. The Parent reviews every field before anything is stored.
        logger.warn('model extraction failed, using the rules fallback', {
          provider: llm.provider,
          modelId: llm.modelId,
          error: describeError(err),
        });
        return ruleBasedPortfolio(text, languageHint);
      }

      try {
        return validateModelPortfolio(json, text);
      } catch (err) {
        if (err instanceof PortfolioFormatError) {
          logger.error('portfolio output invalid', { error: err.message });
          // The model answered, but not in the schema: fall back to the words rather than fail the Parent.
          return ruleBasedPortfolio(text, languageHint);
        }
        throw err;
      }
    },
  };
}
