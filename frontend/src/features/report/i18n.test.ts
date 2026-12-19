import { describe, expect, it } from 'vitest';
import { detectLanguage, messages } from './i18n';

describe('report page i18n', () => {
  it('has every key in both languages, with no empty strings', () => {
    const en = Object.keys(messages.en).sort();
    const hi = Object.keys(messages.hi).sort();
    expect(hi).toEqual(en);
    for (const lang of ['en', 'hi'] as const) {
      for (const [key, value] of Object.entries(messages[lang])) expect(value.trim(), `${lang}.${key}`).not.toBe('');
    }
  });

  it('has the voice intake strings in both languages', () => {
    const keys = ['speak', 'voiceHelp', 'voiceStop', 'voiceRedo', 'voiceRecording', 'voiceUploading', 'voiceTranscribing', 'voiceReview', 'voiceDetected', 'langHindi', 'langEnglish', 'voiceUnavailable', 'voiceDenied', 'voiceNoMic', 'voiceUnsupported', 'voiceFailed', 'voiceTooBig'] as const;
    for (const lang of ['en', 'hi'] as const) for (const k of keys) expect(messages[lang][k].trim(), `${lang}.${k}`).not.toBe('');
    // The Hindi strings are real Devanagari, not copies of the English ones.
    for (const k of keys.filter((k) => k !== 'speak')) expect(messages.hi[k], k).toMatch(/[\u0900-\u097F]/);
  });

  it('follows the browser language', () => {
    expect(detectLanguage('hi')).toBe('hi');
    expect(detectLanguage('hi-IN')).toBe('hi');
    expect(detectLanguage('en-US')).toBe('en');
    expect(detectLanguage('fr')).toBe('en');
    expect(detectLanguage(undefined)).toBe('en');
  });
});
