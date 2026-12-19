import bedrock = require('@aws-sdk/client-bedrock-runtime');
import type { DetectionConfig } from '../utils/config';
import { AppError, describeError } from '../utils/errors';
import { logger } from '../utils/logger';
import { PORTFOLIO_JSON_SHAPE, PortfolioFormatError, parseModelPortfolio } from './portfolioSchema';
import type { Portfolio } from './portfolioSchema';

const SYSTEM_PROMPT = `You extract a structured description of a missing child from a Parent's message, written in English or Hindi.
Rules:
- Output ONLY one JSON object, no prose, no code fence, matching this shape:
${PORTFOLIO_JSON_SHAPE}
- Write all values in English (translate Hindi), using plain colour and clothing words.
- Use null (or an empty array) for anything the Parent did not say. Never guess or invent details.
- "language" is the language the message is written in.`;

export interface PortfolioExtractor {
  extract(text: string, languageHint?: 'en' | 'hi'): Promise<Portfolio>;
}

/** Extracts a Portfolio with a real Bedrock Converse call. Model id and temperature come from detection config. */
export function createPortfolioExtractor(client: bedrock.BedrockRuntimeClient, detection: DetectionConfig): PortfolioExtractor {
  return {
    async extract(text, languageHint) {
      let outputText: string;
      try {
        const res = await client.send(
          new bedrock.ConverseCommand({
            modelId: detection.bedrock.modelId,
            system: [{ text: SYSTEM_PROMPT }],
            messages: [{ role: 'user', content: [{ text: languageHint ? `(The Parent chose language: ${languageHint}; this may be wrong.)\n${text}` : text }] }],
            inferenceConfig: { temperature: detection.bedrock.temperature, maxTokens: 1000 },
          }),
        );
        const block = res.output?.message?.content?.find((c) => typeof c.text === 'string');
        if (!block?.text) throw new Error(`Bedrock returned no text (stopReason=${res.stopReason ?? 'unknown'})`);
        outputText = block.text;
      } catch (err) {
        // Surface the real Bedrock error; never substitute a made-up Portfolio.
        logger.error('bedrock converse failed', { modelId: detection.bedrock.modelId, error: describeError(err) });
        throw new AppError(502, 'portfolio_extraction_failed', `Portfolio extraction failed: ${describeError(err)}`);
      }
      try {
        return parseModelPortfolio(outputText, text);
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
