import axios from 'axios';
import { api } from '../../lib/api';

export const MAX_RECORD_SECONDS = 60;
export const MAX_AUDIO_BYTES = 5 * 1024 * 1024;

export type AudioType = 'audio/webm' | 'audio/ogg' | 'audio/mp4';

/** Best first: webm/opus (Chrome, Edge, Firefox desktop), ogg/opus (Firefox), mp4/aac (Safari). */
export const RECORDER_MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];

/** The first candidate the browser can record, or null when none is supported. */
export function pickMimeType(isSupported: (mime: string) => boolean): string | null {
  return RECORDER_MIME_CANDIDATES.find((m) => isSupported(m)) ?? null;
}

/** The container type the API accepts, without the codecs suffix. */
export function baseAudioType(mime: string): AudioType | null {
  const base = mime.split(';')[0].trim().toLowerCase();
  return base === 'audio/webm' || base === 'audio/ogg' || base === 'audio/mp4' ? base : null;
}

export interface Transcript {
  text: string;
  language: 'en' | 'hi';
  confidence?: number;
}

export type VoiceFailure = 'unavailable' | 'rateLimited' | 'network' | 'failed';

export class VoiceError extends Error {
  constructor(public readonly kind: VoiceFailure) {
    super(kind);
  }
}

export function voiceFailureKind(err: unknown): VoiceFailure {
  if (err instanceof VoiceError) return err.kind;
  if (!axios.isAxiosError(err) || !err.response) return 'network';
  const code = (err.response.data as { error?: { code?: string } } | undefined)?.error?.code;
  if (err.response.status === 503 && code === 'transcription_unavailable') return 'unavailable';
  if (err.response.status === 429) return 'rateLimited';
  return 'failed';
}

const POLL_MS = 2000;
const GIVE_UP_MS = 150_000;

/**
 * Uploads the recording straight to the private bucket, starts the batch job and waits for the transcript.
 * Throws VoiceError / axios errors; map them with voiceFailureKind. `signal.aborted` stops the wait quietly.
 */
export async function transcribeRecording(audio: Blob, signal: { aborted: boolean }, onStarted?: () => void): Promise<Transcript | null> {
  const contentType = baseAudioType(audio.type);
  if (!contentType) throw new VoiceError('failed');
  const { jobId, uploadUrl } = (await api.post<{ jobId: string; uploadUrl: string }>('/transcriptions', { contentType, size: audio.size })).data;
  // Plain fetch: the S3 URL must not receive the app's Authorization header.
  const put = await fetch(uploadUrl, { method: 'PUT', headers: { 'content-type': contentType }, body: audio });
  if (!put.ok) throw new VoiceError('failed');
  await api.post(`/transcriptions/${jobId}/start`);
  onStarted?.();
  const deadline = Date.now() + GIVE_UP_MS;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, POLL_MS));
    if (signal.aborted) return null;
    const res = (await api.get<{ status: 'IN_PROGRESS' | 'COMPLETED' | 'FAILED' } & Partial<Transcript>>(`/transcriptions/${jobId}`)).data;
    if (res.status === 'COMPLETED' && res.text && res.language) return { text: res.text, language: res.language, confidence: res.confidence };
    if (res.status === 'FAILED') throw new VoiceError('failed');
  }
  throw new VoiceError('failed');
}
