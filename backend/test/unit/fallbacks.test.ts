import { describe, expect, it } from 'vitest';
import { ruleBasedPortfolio } from '../../src/services/portfolioRules';
import { templateAnnouncement } from '../../src/services/announcementService';

/**
 * The no-model fallbacks: they only restate the Parent's words / the Portfolio facts, so the flow
 * still works when Bedrock is blocked and no hosted provider is available.
 */
describe('rules-based Portfolio fallback', () => {
  it('pairs each colour with its own garment', () => {
    const p = ruleBasedPortfolio(
      'My son is 7 years old, red puffer jacket, blue jeans, white sneakers, yellow backpack and black hair.',
    );
    expect(p.approximateAge).toBe('7 years');
    expect(p.clothing).toEqual([
      { item: 'jacket', colour: 'red' },
      { item: 'jeans', colour: 'blue' },
      { item: 'shoes', colour: 'white' },
    ]);
    expect(p.backpack).toEqual({ present: true, colour: 'yellow' });
    expect(p.hair).toBe('black hair');
    expect(p.language).toBe('en');
  });

  it('understands Hindi words and keeps the language', () => {
    const p = ruleBasedPortfolio('मेरा बेटा 5 साल का है, लाल जैकेट, नीली जींस और पीला बैग पहने हुए है।');
    expect(p.language).toBe('hi');
    expect(p.approximateAge).toBe('5 years');
    expect(p.clothing).toEqual([
      { item: 'jacket', colour: 'red' },
      { item: 'jeans', colour: 'blue' },
    ]);
    expect(p.backpack).toMatchObject({ present: true, colour: 'yellow' });
  });

  it('invents nothing when the text has no appearance details', () => {
    const p = ruleBasedPortfolio('My child is missing near the main gate.');
    expect(p.clothing).toEqual([]);
    expect(p.backpack).toEqual({ present: null, colour: null });
    expect(p.approximateAge).toBeNull();
    expect(p.hair).toBeNull();
    expect(p.originalText).toBe('My child is missing near the main gate.');
  });
});

describe('Hindi announcement template', () => {
  it('uses only the Portfolio facts and the zone name', () => {
    const text = templateAnnouncement({
      portfolio: ruleBasedPortfolio('7 years, red jacket, yellow backpack'),
      zoneLabelHi: 'मुख्य द्वार',
    });
    expect(text).toContain('मुख्य द्वार');
    expect(text).toContain('लाल जैकेट');
    expect(text).toContain('पीला बैकपैक');
    expect(text).toMatch(/[\u0900-\u097F]/);
  });
});
