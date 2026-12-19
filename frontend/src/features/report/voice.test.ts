import { describe, expect, it } from 'vitest';
import { RECORDER_MIME_CANDIDATES, VoiceError, baseAudioType, pickMimeType, voiceFailureKind } from './voice';

describe('recorder mime type selection', () => {
  it('prefers webm/opus, then ogg, then mp4 (Safari)', () => {
    expect(pickMimeType(() => true)).toBe('audio/webm;codecs=opus');
    expect(pickMimeType((m) => m.startsWith('audio/ogg') || m === 'audio/mp4')).toBe('audio/ogg;codecs=opus');
    expect(pickMimeType((m) => m === 'audio/mp4')).toBe('audio/mp4');
  });

  it('returns null when nothing is recordable', () => {
    expect(pickMimeType(() => false)).toBeNull();
  });

  it('every candidate maps to a container the API accepts', () => {
    for (const m of RECORDER_MIME_CANDIDATES) expect(baseAudioType(m), m).not.toBeNull();
    expect(baseAudioType('audio/webm;codecs=opus')).toBe('audio/webm');
    expect(baseAudioType('audio/mpeg')).toBeNull();
  });
});

describe('failure classification', () => {
  it('passes VoiceError kinds through and treats unknown errors as network', () => {
    expect(voiceFailureKind(new VoiceError('unavailable'))).toBe('unavailable');
    expect(voiceFailureKind(new Error('x'))).toBe('network');
  });
});
