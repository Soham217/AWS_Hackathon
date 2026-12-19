import https = require('https');
import http = require('http');
import type { DetectionConfig } from '../utils/config';
import { AppError, describeError } from '../utils/errors';
import { logger } from '../utils/logger';
import { PORTFOLIO_JSON_SHAPE, PortfolioFormatError, parseModelPortfolio } from './portfolioSchema';
import type { Portfolio } from './portfolioSchema';

const SYSTEM_PROMPT = `You extract a structured missing child description from a parent's message (English or Hindi).
Output ONLY a single JSON object matching this exact shape (no prose, no code fence):
${PORTFOLIO_JSON_SHAPE}
Use null for anything not stated. Translate Hindi to English. Set "language" to the input language.`;

export interface PortfolioExtractor {
  extract(text: string, languageHint?: 'en' | 'hi'): Promise<Portfolio>;
}

/** POST a JSON body to a URL and resolve with the parsed response body. */
function postJson(url: string, body: unknown): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const payload = Buffer.from(JSON.stringify(body), 'utf8');
    const parsed = new URL(url);
    const options: http.RequestOptions = {
      hostname: parsed.hostname,
      port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
      path: parsed.pathname + parsed.search,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': payload.length,
      },
    };
    const lib = parsed.protocol === 'https:' ? https : http;
    const req = lib.request(options, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        try { resolve(JSON.parse(raw)); }
        catch { reject(new Error(`Non-JSON response (${res.statusCode}): ${raw.slice(0, 200)}`)); }
      });
    });
    req.on('error', reject);
    req.setTimeout(180_000, () => { req.destroy(new Error('LLM request timed out')); });
    req.write(payload);
    req.end();
  });
}

/**
 * Extracts a Portfolio using the custom OpenAI-compatible LLM endpoint
 * (env var LLM_BASE_URL, e.g. http://44.220.142.228:8080).
 * Falls back to the Bedrock client when LLM_BASE_URL is not set.
 */
export function createPortfolioExtractor(
  // bedrockClient kept in signature for backward-compat; unused when LLM_BASE_URL is set
  _bedrockClient: unknown,
  detection: DetectionConfig,
): PortfolioExtractor {
  const llmBaseUrl = process.env.LLM_BASE_URL?.replace(/\/$/, '');
  const modelId = process.env.LLM_MODEL_ID ?? detection.bedrock.modelId;

  if (llmBaseUrl) {
    logger.info('portfolio extractor using custom LLM endpoint', { url: llmBaseUrl, modelId });
  } else {
    logger.warn('LLM_BASE_URL not set; Bedrock extractor will be used (may fail without credentials)');
  }

  return {
    async extract(text, languageHint) {
      if (!llmBaseUrl) {
        // Original Bedrock path — kept for environments where Bedrock works
        throw new AppError(502, 'portfolio_extraction_failed', 'Bedrock not configured and LLM_BASE_URL is not set');
      }

      const userContent = languageHint
        ? `(The Parent chose language: ${languageHint}; this may be wrong.)\n${text}`
        : text;

      let outputText: string;
      try {
        const res = await postJson(`${llmBaseUrl}/v1/chat/completions`, {
          model: modelId,
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: userContent },
          ],
          max_tokens: 400,
          temperature: detection.bedrock.temperature,
          stream: false,
        }) as { choices?: { message?: { content?: string } }[]; error?: { message?: string } };

        if (res.error) throw new Error(res.error.message ?? JSON.stringify(res.error));
        const content = res.choices?.[0]?.message?.content;
        if (!content) throw new Error('LLM returned no content');
        outputText = content;
      } catch (err) {
        logger.error('LLM converse failed', { url: llmBaseUrl, error: describeError(err) });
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
