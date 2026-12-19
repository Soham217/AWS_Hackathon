import { describe, expect, it } from 'vitest';
import { buildConfirmationMessage, describePortfolio, istString, mapsLink } from '../../src/services/confirmationMessage';
import { buildAnnouncementPrompt, validateAnnouncementText } from '../../src/services/announcementService';

const portfolio = {
  originalText: 'secret words of the Parent',
  language: 'en' as const,
  clothing: [{ item: 'sweater', colour: 'red' }],
  jacketColour: null,
  backpack: { present: true, colour: 'green' },
  heightCue: 'about 4 feet',
  approximateAge: '6 years',
  hair: null,
  otherDetails: [],
};

describe('Confirmation message', () => {
  const when = new Date('2026-12-19T10:00:00Z');
  const msg = buildConfirmationMessage({
    caseId: 'c1',
    portfolio,
    zoneLabel: { en: 'Main Gate', hi: 'मुख्य द्वार' },
    location: { lat: 26.9141, lng: 75.7893, errorRadiusMeters: 7.2, droneId: 'd', droneAltitudeMeters: 30, estimatedAt: 'x' },
    matchScore: 83.6,
    confirmedAt: when,
    capturedAt: '2026-12-19T09:59:30Z',
    frameUrl: 'https://s3.example/frame?X-Amz-Signature=abc&x=1',
    frameUrlSeconds: 900,
  });

  it('carries every listed detail', () => {
    expect(msg.subject.length).toBeLessThanOrEqual(100);
    expect(msg.subject).toMatch(/^[\x20-\x7e]+$/);
    for (const part of ['Age: 6 years', 'Clothing: red sweater', 'Backpack: green', 'Main Gate', 'https://www.google.com/maps?q=26.9141,75.7893', '2026-12-19T10:00:00.000Z', '15:30:00 IST', 'Match confidence: 84 / 100', 'https://s3.example/frame', 'expires in 15 minutes', 'confirmed it']) {
      expect(msg.text).toContain(part);
    }
    expect(msg.html).toContain('x=1');
    expect(msg.html).toContain('&amp;');
  });

  it('never includes the Parent words', () => {
    expect(msg.text).not.toContain('secret words');
    expect(msg.html).not.toContain('secret words');
  });

  it('says so when there is no location or frame', () => {
    const m = buildConfirmationMessage({ caseId: 'c1', portfolio, matchScore: 70, confirmedAt: when });
    expect(m.text).toContain('Estimated location: not available');
    expect(m.text).toContain('Annotated frame: not available');
  });

  it('formats IST and map links', () => {
    expect(istString(when)).toBe('2026-12-19 15:30:00 IST');
    expect(mapsLink(1.5, -2)).toBe('https://www.google.com/maps?q=1.5,-2');
    expect(describePortfolio({ ...portfolio, clothing: [], backpack: { present: null, colour: null }, heightCue: null, approximateAge: null })).toEqual(['No description details were recorded.']);
  });
});

describe('Announcement text', () => {
  it('the prompt has Portfolio facts and the Hindi zone but no photo, email or original words', () => {
    const p = buildAnnouncementPrompt({ portfolio, zoneLabelHi: 'मुख्य द्वार' });
    expect(p).toContain('मुख्य द्वार');
    expect(p).toContain('sweater');
    expect(p).not.toContain('secret words');
    expect(p).not.toMatch(/@|photoKeys|parentEmail/);
  });

  it('accepts Hindi and rejects empty, English-only or oversized output', () => {
    expect(validateAnnouncementText(' "एक बच्चा मिला है।" ')).toBe('एक बच्चा मिला है।');
    expect(() => validateAnnouncementText('')).toThrow(/empty/);
    expect(() => validateAnnouncementText('A child was found')).toThrow(/Hindi/);
    expect(() => validateAnnouncementText('क'.repeat(901))).toThrow(/too long/);
  });
});
