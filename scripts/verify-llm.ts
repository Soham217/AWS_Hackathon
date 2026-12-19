/**
 * Real-call check of the configured model provider (config/detection.json `llm.provider`).
 * Makes one text call and one image call through the backend adapter and prints PASS or FAIL.
 * Never prints the API key. Run through scripts/verify-llm.ps1 (or: cd backend; npx tsx ../scripts/verify-llm.ts).
 *
 * The image is a CC0 photo from Wikimedia Commons, downloaded to tmp/ (gitignored) on first use.
 */
import fs = require('fs');
import path = require('path');
import { loadConfig } from '../backend/src/utils/config';
import { createLlmProvider, sanitise } from '../backend/src/services/llm';
import { PORTFOLIO_JSON_SCHEMA, PORTFOLIO_JSON_SHAPE, validateModelPortfolio } from '../backend/src/services/portfolioSchema';

const PHOTO_URL = 'https://commons.wikimedia.org/wiki/Special:FilePath/Boy-in-brown-hoodie-carrying-red-backpack-while-walking-on-207697.jpg?width=640';
const PHOTO_PATH = path.resolve(__dirname, '..', 'tmp', 'verify-llm-photo.jpg');
const HINDI = '\u0932\u093e\u0932 \u091c\u0948\u0915\u0947\u091f \u0914\u0930 \u0928\u0940\u0932\u093e \u092c\u0948\u0917 \u0935\u093e\u0932\u093e \u091b\u0939 \u0938\u093e\u0932 \u0915\u093e \u0932\u0921\u093c\u0915\u093e';

const SCORE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['score', 'attributes', 'reasoning'],
  properties: {
    score: { type: 'integer', minimum: 0, maximum: 100 },
    attributes: { type: 'array', items: { type: 'object', required: ['name', 'expected', 'observed', 'match'] } },
    reasoning: { type: 'string' },
  },
};

async function photo(): Promise<Buffer> {
  if (!fs.existsSync(PHOTO_PATH)) {
    const res = await fetch(PHOTO_URL, { headers: { 'user-agent': 'SafeHavenAerialHackathon/1.0 (verify-llm fixture download)' } });
    if (!res.ok) throw new Error(`cannot download the test photo: HTTP ${res.status}`);
    fs.mkdirSync(path.dirname(PHOTO_PATH), { recursive: true });
    fs.writeFileSync(PHOTO_PATH, Buffer.from(await res.arrayBuffer()));
  }
  return fs.readFileSync(PHOTO_PATH);
}

async function step(name: string, fn: () => Promise<string>): Promise<boolean> {
  const t = Date.now();
  try {
    const detail = await fn();
    console.log(`PASS  ${name} (${Date.now() - t} ms): ${detail}`);
    return true;
  } catch (err) {
    console.log(`FAIL  ${name} (${Date.now() - t} ms): ${sanitise(err instanceof Error ? `${err.name}: ${err.message}` : String(err))}`);
    return false;
  }
}

async function main(): Promise<number> {
  const config = loadConfig();
  const llm = createLlmProvider(config.detection);
  console.log(`Model provider: ${llm.provider}/${llm.modelId}`);

  const results = [
    await step('text call (generateText)', async () => {
      const text = await llm.generateText({ task: 'verify-text', userText: 'Reply with the single word: ready', maxTokens: 50 });
      if (!/ready/i.test(text)) throw new Error(`unexpected reply: ${text.slice(0, 80)}`);
      return `reply "${text.slice(0, 40)}"`;
    }),
    await step('text JSON call (Hindi Portfolio extraction)', async () => {
      const json = await llm.generateStructured({
        task: 'verify-portfolio',
        systemPrompt: `You extract a structured description of a missing child. Output ONLY one JSON object matching this shape:\n${PORTFOLIO_JSON_SHAPE}\nWrite values in English. Use null for anything not stated.`,
        userText: HINDI,
        jsonSchema: PORTFOLIO_JSON_SCHEMA,
        maxTokens: 1000,
      });
      const p = validateModelPortfolio(json, HINDI);
      return `jacket=${p.jacketColour}, backpack=${p.backpack.colour}, language=${p.language}`;
    }),
    await step('image JSON call (generateStructured with a photo)', async () => {
      const bytes = await photo();
      const json = (await llm.generateStructured({
        task: 'verify-image',
        systemPrompt:
          'You compare the person in the photo with a description. Output ONLY one JSON object: {"score": integer 0-100, "attributes": [{"name","expected","observed","match": true|false|"unknown"}], "reasoning": string}.',
        userText: 'Description (JSON): {"jacketColour":"brown","backpack":{"present":true,"colour":"red"}}',
        images: [{ bytes, mime: 'image/jpeg' }],
        jsonSchema: SCORE_SCHEMA,
        maxTokens: 1200,
      })) as { score?: unknown; attributes?: unknown; reasoning?: unknown };
      if (typeof json.score !== 'number' || !Array.isArray(json.attributes) || typeof json.reasoning !== 'string') {
        throw new Error('image answer is not in the scoring shape');
      }
      return `score=${json.score}, ${json.attributes.length} attributes`;
    }),
  ];
  const ok = results.every(Boolean);
  console.log(ok ? 'RESULT: PASS' : 'RESULT: FAIL');
  return ok ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.log(`FAIL  ${sanitise(err instanceof Error ? `${err.name}: ${err.message}` : String(err))}`);
    process.exit(1);
  },
);
