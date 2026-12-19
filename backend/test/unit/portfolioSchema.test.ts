import { describe, expect, it } from 'vitest';
import { parseModelPortfolio, PortfolioFormatError } from '../../src/services/portfolioSchema';

const valid = {
  language: 'en',
  clothing: [{ item: 't-shirt', colour: 'red' }],
  jacketColour: 'navy',
  backpack: { present: true, colour: 'green' },
  heightCue: null,
  approximateAge: '6 years',
  hair: 'black',
  otherDetails: [],
};

describe('Portfolio JSON validation', () => {
  it('accepts a valid model answer and sets originalText from the Parent input', () => {
    const p = parseModelPortfolio(JSON.stringify(valid), 'my son');
    expect(p.originalText).toBe('my son');
    expect(p.jacketColour).toBe('navy');
  });

  it('accepts one surrounding code fence', () => {
    const p = parseModelPortfolio('```json\n' + JSON.stringify(valid) + '\n```', 'x');
    expect(p.language).toBe('en');
  });

  it('rejects non-JSON output', () => {
    expect(() => parseModelPortfolio('Sure! Here is the JSON', 'x')).toThrow(PortfolioFormatError);
  });

  it('rejects a missing field instead of inventing a value', () => {
    const { hair: _hair, ...missing } = valid;
    expect(() => parseModelPortfolio(JSON.stringify(missing), 'x')).toThrow(/hair/);
  });

  it('rejects an unknown language and unexpected extra fields', () => {
    expect(() => parseModelPortfolio(JSON.stringify({ ...valid, language: 'fr' }), 'x')).toThrow(/language/);
    expect(() => parseModelPortfolio(JSON.stringify({ ...valid, name: 'Aarav' }), 'x')).toThrow(PortfolioFormatError);
  });

  it('rejects wrong types', () => {
    expect(() => parseModelPortfolio(JSON.stringify({ ...valid, backpack: { present: 'yes', colour: null } }), 'x')).toThrow(/backpack/);
  });
});
