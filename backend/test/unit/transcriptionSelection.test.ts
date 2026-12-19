import fs = require('fs');
import path = require('path');
import { describe, expect, it } from 'vitest';
import type { AwsClients } from '../../src/services/awsClients';
import { activeTranscriptionProvider, createTranscriptionProvider } from '../../src/services/transcriptionFactory';
import { LocalWhisperTranscriptionProvider } from '../../src/services/transcriptionLocal';
import { AmazonTranscribeProvider, NotConfiguredTranscriptionProvider } from '../../src/services/transcriptionProvider';
import { parseDetectionConfig } from '../../src/utils/config';
import type { AwsConfig } from '../../src/utils/config';

const raw = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', '..', '..', 'config', 'detection.json'), 'utf8'));
const detection = (transcription: unknown) => parseDetectionConfig({ ...structuredClone(raw), transcription });
// Constructing providers makes no AWS call, so inert stand-ins are enough to check which class is selected.
const clients = { s3: {}, transcribe: {} } as unknown as Pick<AwsClients, 's3' | 'transcribe'>;
const aws = { bucket: 'b' } as AwsConfig;
const pick = (t: unknown) => createTranscriptionProvider(clients, aws, detection(t));

describe('transcription provider selection (config/detection.json transcription.provider)', () => {
  it('the shipped config selects local-whisper with the loopback service URL', () => {
    const d = parseDetectionConfig(raw);
    expect(d.transcription.provider).toBe('local-whisper');
    expect(d.transcription.local.url).toBe('http://127.0.0.1:8765');
    expect(createTranscriptionProvider(clients, aws, d)).toBeInstanceOf(LocalWhisperTranscriptionProvider);
  });

  it('defaults to local-whisper when only enabled is given (older configs keep working)', () => {
    const d = detection({ enabled: true });
    expect(d.transcription.provider).toBe('local-whisper');
    expect(d.transcription.local).toEqual({ url: 'http://127.0.0.1:8765', timeoutSeconds: 120, resultTtlSeconds: 300 });
  });

  it.each([
    ['local-whisper', LocalWhisperTranscriptionProvider],
    ['amazon-transcribe', AmazonTranscribeProvider],
    ['none', NotConfiguredTranscriptionProvider],
  ] as const)('provider %s selects its implementation', (provider, cls) => {
    expect(pick({ enabled: true, provider })).toBeInstanceOf(cls);
    expect(activeTranscriptionProvider(detection({ enabled: true, provider }))).toBe(provider);
  });

  it('enabled=false wins over any provider', () => {
    expect(pick({ enabled: false, provider: 'amazon-transcribe' })).toBeInstanceOf(NotConfiguredTranscriptionProvider);
    expect(activeTranscriptionProvider(detection({ enabled: false, provider: 'local-whisper' }))).toBe('disabled');
  });

  it('an unknown provider fails fast at config load and names the key', () => {
    expect(() => detection({ enabled: true, provider: 'whisper-cloud' })).toThrow(/transcription\.provider/);
  });

  it('rejects a bad service URL and non-positive timeouts', () => {
    expect(() => detection({ enabled: true, provider: 'local-whisper', local: { url: 'not a url' } })).toThrow(/transcription\.local\.url/);
    expect(() => detection({ enabled: true, provider: 'local-whisper', local: { timeoutSeconds: 0 } })).toThrow(/timeoutSeconds/);
  });
});
