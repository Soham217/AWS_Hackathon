import { describe, expect, it } from 'vitest';
import { MAX_AUDIO_BYTES, sniffAudioType } from '../../src/utils/audioType';
import type { TranscriptionProvider } from '../../src/services/transcriptionProvider';
import { JOB_ID_PATTERN, NotConfiguredTranscriptionProvider, audioKey, languageFromCode, newJobId, outputKey } from '../../src/services/transcriptionProvider';
import { parseDetectionConfig } from '../../src/utils/config';
import { AppError } from '../../src/utils/errors';
import { transcriptionJobIdSchema, transcriptionUploadSchema } from '../../src/utils/validation';

describe('transcription upload request', () => {
  it('accepts the three recorder containers up to 5 MB', () => {
    for (const contentType of ['audio/webm', 'audio/ogg', 'audio/mp4']) {
      expect(transcriptionUploadSchema.safeParse({ contentType, size: MAX_AUDIO_BYTES }).success).toBe(true);
    }
  });

  it('rejects other types, empty or oversize files, fractions and extra fields', () => {
    const bad = [
      { contentType: 'audio/mpeg', size: 100 },
      { contentType: 'audio/webm;codecs=opus', size: 100 },
      { contentType: 'image/png', size: 100 },
      { contentType: 'audio/webm', size: 0 },
      { contentType: 'audio/webm', size: MAX_AUDIO_BYTES + 1 },
      { contentType: 'audio/webm', size: 10.5 },
      { contentType: 'audio/webm', size: 100, key: 'x' },
      { size: 100 },
    ];
    for (const b of bad) expect(transcriptionUploadSchema.safeParse(b).success, JSON.stringify(b)).toBe(false);
  });
});

describe('transcription job id', () => {
  it('is safehaven- plus 128 random bits in hex, and unique', () => {
    const ids = new Set(Array.from({ length: 200 }, newJobId));
    expect(ids.size).toBe(200);
    for (const id of ids) {
      expect(id).toMatch(/^safehaven-[0-9a-f]{32}$/);
      expect(JOB_ID_PATTERN.test(id)).toBe(true);
      expect(transcriptionJobIdSchema.safeParse(id).success).toBe(true);
    }
  });

  it('rejects anything that could escape the temporary S3 prefix', () => {
    for (const bad of ['', 'safehaven-abc', 'safehaven-../../cases', `safehaven-${'a'.repeat(31)}`, `safehaven-${'A'.repeat(32)}`, `x-${'a'.repeat(32)}`, `safehaven-${'a'.repeat(33)}`]) {
      expect(transcriptionJobIdSchema.safeParse(bad).success, bad).toBe(false);
    }
  });

  it('puts audio and output under transcribe/<random>/', () => {
    const id = newJobId();
    const hex = id.slice('safehaven-'.length);
    expect(audioKey(id, 'audio/webm')).toBe(`transcribe/${hex}/0.webm`);
    expect(audioKey(id, 'audio/mp4')).toBe(`transcribe/${hex}/0.mp4`);
    expect(outputKey(id)).toBe(`transcribe/${hex}/out.json`);
  });
});

describe('audio magic bytes', () => {
  it('recognises webm, ogg and mp4 and nothing else', () => {
    expect(sniffAudioType(Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0x01]))).toBe('audio/webm');
    expect(sniffAudioType(Buffer.from('OggS\0\0\0\0'))).toBe('audio/ogg');
    expect(sniffAudioType(Buffer.from([0, 0, 0, 0x20, ...Buffer.from('ftypM4A ')]))).toBe('audio/mp4');
    expect(sniffAudioType(Buffer.from('ID3\x04'))).toBeNull();
    expect(sniffAudioType(Buffer.from('<html>'))).toBeNull();
    expect(sniffAudioType(Buffer.alloc(0))).toBeNull();
  });
});

describe('language mapping', () => {
  it('maps Transcribe codes to hi or en', () => {
    expect(languageFromCode('hi-IN')).toBe('hi');
    expect(languageFromCode('en-IN')).toBe('en');
    expect(languageFromCode('en-US')).toBe('en');
    expect(languageFromCode('ta-IN')).toBeNull();
    expect(languageFromCode(undefined)).toBeNull();
  });
});

describe('NotConfiguredTranscriptionProvider', () => {
  it('fails every step with 503 transcription_unavailable so the UI can fall back to typing', async () => {
    const p: TranscriptionProvider = new NotConfiguredTranscriptionProvider();
    for (const call of [() => p.createUpload('audio/webm', 10), () => p.start('x'), () => p.get('x')]) {
      const err = await call().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).status).toBe(503);
      expect((err as AppError).code).toBe('transcription_unavailable');
    }
  });
});

describe('transcription config', () => {
  const base = {
    bedrock: { modelId: 'm', temperature: 0 },
    weights: { face: 0.6, description: 0.4 },
    matchThreshold: 70,
    minFaceSimilarity: 80,
    window: { size: 5, requiredPasses: 3 },
    analysisFps: 1,
    caseTimeoutMinutes: 30,
    faceQuality: { minFacePixels: 40, minSharpness: 40, minBrightness: 30, maxPoseYaw: 45 },
    presignedUrlSeconds: 900,
    securityEmail: '',
    announcementLanguage: 'hi',
    pollyVoice: 'Kajal',
  };
  it('defaults to enabled and can be switched off', () => {
    expect(parseDetectionConfig(base).transcription.enabled).toBe(true);
    expect(parseDetectionConfig({ ...base, transcription: { enabled: false } }).transcription.enabled).toBe(false);
  });
});
