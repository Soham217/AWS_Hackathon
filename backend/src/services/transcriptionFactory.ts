import type s3 = require('@aws-sdk/client-s3');
import type transcribe = require('@aws-sdk/client-transcribe');
import type { AwsConfig, DetectionConfig } from '../utils/config';
import { LocalWhisperTranscriptionProvider } from './transcriptionLocal';
import { AmazonTranscribeProvider, NotConfiguredTranscriptionProvider } from './transcriptionProvider';
import type { TranscriptionProvider } from './transcriptionProvider';

export type TranscriptionProviderName = DetectionConfig['transcription']['provider'] | 'disabled';

/**
 * Picks the voice-to-text implementation from config/detection.json `transcription`.
 * `enabled: false` always wins. An unknown provider is rejected by config validation before this runs;
 * the default branch is a second fail-fast guard for callers that build a config by hand.
 */
export function createTranscriptionProvider(
  clients: { s3: s3.S3Client; transcribe: transcribe.TranscribeClient },
  aws: AwsConfig,
  detection: DetectionConfig,
): TranscriptionProvider {
  const t = detection.transcription;
  if (!t.enabled) return new NotConfiguredTranscriptionProvider();
  switch (t.provider) {
    case 'local-whisper':
      return new LocalWhisperTranscriptionProvider(clients.s3, aws, detection, t.local);
    case 'amazon-transcribe':
      return new AmazonTranscribeProvider(clients.s3, clients.transcribe, aws, detection);
    case 'none':
      return new NotConfiguredTranscriptionProvider();
    default:
      throw new Error(`Unknown transcription.provider: ${String(t.provider)}`);
  }
}

/** The provider name reported by GET /api/health. */
export function activeTranscriptionProvider(detection: DetectionConfig): TranscriptionProviderName {
  const t = detection.transcription;
  if (!t.enabled) return 'disabled';
  return t.provider;
}
