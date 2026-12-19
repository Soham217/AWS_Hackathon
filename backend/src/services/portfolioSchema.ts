import zod = require('zod');

const { z } = zod;

const text = z.string().trim().min(1).max(200);
const nullableText = text.nullable();

/** What the model must return. `null` means "not stated by the Parent"; values are never guessed. */
export const modelPortfolioSchema = z
  .object({
    language: z.enum(['en', 'hi']),
    clothing: z.array(z.object({ item: text, colour: nullableText }).strict()).max(20),
    jacketColour: nullableText,
    backpack: z.object({ present: z.boolean().nullable(), colour: nullableText }).strict(),
    heightCue: nullableText,
    approximateAge: nullableText,
    hair: nullableText,
    otherDetails: z.array(text).max(20),
  })
  .strict();

/** The stored Portfolio: the model fields plus the Parent's original text, set by us and not by the model. */
export const portfolioSchema = modelPortfolioSchema.extend({ originalText: z.string().min(1).max(2000) }).strict();

export type Portfolio = zod.infer<typeof portfolioSchema>;

/** The JSON schema description given to the model in the prompt. Keep in sync with modelPortfolioSchema. */
export const PORTFOLIO_JSON_SHAPE = `{
  "language": "en" | "hi",            // language the Parent wrote in
  "clothing": [{ "item": string, "colour": string | null }],
  "jacketColour": string | null,
  "backpack": { "present": boolean | null, "colour": string | null },
  "heightCue": string | null,         // e.g. "about 4 feet", "reaches the parent's waist"
  "approximateAge": string | null,    // e.g. "6 years"
  "hair": string | null,
  "otherDetails": string[]            // anything else useful: shoes, glasses, toy, marks
}`;

/** JSON Schema of modelPortfolioSchema, sent to the model by the provider adapter. */
export const PORTFOLIO_JSON_SCHEMA = z.toJSONSchema(modelPortfolioSchema) as Record<string, unknown>;

/** Strictly validates the JSON the model returned (already parsed by the adapter). Nothing is repaired. */
export function validateModelPortfolio(json: unknown, originalText: string): Portfolio {
  const parsed = modelPortfolioSchema.safeParse(json);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
    throw new PortfolioFormatError(`Model output does not match the Portfolio schema: ${issues}`);
  }
  return { ...parsed.data, originalText };
}

/** Strips one surrounding markdown code fence, if present, then parses and validates strictly. */
export function parseModelPortfolio(rawText: string, originalText: string): Portfolio {
  let body = rawText.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(body);
  if (fence) body = fence[1];
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    throw new PortfolioFormatError('Model output is not valid JSON');
  }
  return validateModelPortfolio(json, originalText);
}

export class PortfolioFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PortfolioFormatError';
  }
}
