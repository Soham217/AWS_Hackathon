import s3 = require('@aws-sdk/client-s3');
import type { AwsConfig, DetectionConfig } from '../utils/config';
import { MAX_AUDIO_BYTES, audioTypeFromKey, sniffAudioType } from '../utils/audioType';
import type { AudioType } from '../utils/audioType';
import { AppError, describeError } from '../utils/errors';
import { logger } from '../utils/logger';
import { presign } from '../utils/presign';
import { audioKey, jobPrefix, languageFromCode, newJobId, unavailable } from './transcriptionProvider';
import type { Transcript, TranscriptionProvider, TranscriptionResult, UploadTicket } from './transcriptionProvider';

export type LocalWhisperSettings = DetectionConfig['transcription']['local'];

/** Reason codes returned in the 503 `transcription_unavailable` body. */
export const LOCAL_REASONS = {
  unreachable: 'local_service_unreachable',
  timeout: 'local_service_timeout',
  busy: 'local_service_busy',
  capacity: 'local_jobs_capacity',
} as const;

const MAX_TRANSCRIPT_CHARS = 2000;
const HEALTH_TIMEOUT_MS = 3000;
/** Upper bound on remembered jobs, so a flood of starts cannot grow memory without limit. */
const MAX_JOBS = 500;

type Job =
  | { state: 'IN_PROGRESS'; expiresAt: number }
  | { state: 'COMPLETED'; transcript: Transcript; expiresAt: number }
  | { state: 'FAILED'; expiresAt: number }
  | { state: 'UNAVAILABLE'; reason: string; expiresAt: number };

interface ServiceReply {
  text?: string;
  language?: string;
  languageProbability?: number;
}

/**
 * Transcribes with the local Whisper service in `transcriber/`. The browser flow is the same as for Amazon Transcribe:
 * it PUTs the audio to a private S3 key, calls `start`, then polls `get`. `start` checks the file, then a background
 * task downloads the audio server-side and POSTs it to the service. The result waits in an in-memory map keyed by the
 * unguessable job id and is dropped when it is read, or after `resultTtlSeconds`.
 *
 * The map lives in this process, so it assumes one API instance (the Fargate service runs a single task). With several
 * instances behind a load balancer, `get` could reach an instance that has no record and answer 404; use
 * `amazon-transcribe` (stateless) or sticky routing then.
 */
export class LocalWhisperTranscriptionProvider implements TranscriptionProvider {
  private readonly jobs = new Map<string, Job>();

  constructor(
    private readonly s3Client: s3.S3Client,
    private readonly aws: AwsConfig,
    private readonly detection: DetectionConfig,
    private readonly local: LocalWhisperSettings,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async createUpload(contentType: AudioType, size: number): Promise<UploadTicket> {
    const jobId = newJobId();
    const { url: uploadUrl } = await presign(
      this.s3Client,
      new s3.PutObjectCommand({ Bucket: this.aws.bucket, Key: audioKey(jobId, contentType), ContentType: contentType, ContentLength: size }),
      { configuredSeconds: this.detection.presignedUrlSeconds, signableHeaders: new Set(['content-type', 'content-length']) },
    );
    return { jobId, uploadUrl, contentType };
  }

  async start(jobId: string): Promise<void> {
    this.sweep();
    if (this.jobs.has(jobId)) return; // already started: idempotent
    const key = await this.findAudio(jobId);
    const head = await this.s3Client.send(new s3.GetObjectCommand({ Bucket: this.aws.bucket, Key: key, Range: 'bytes=0-15' }));
    const bytes = await head.Body!.transformToByteArray();
    const total = Number(/\/(\d+)$/.exec(head.ContentRange ?? '')?.[1] ?? head.ContentLength ?? 0);
    const sniffed = sniffAudioType(bytes);
    if (total > MAX_AUDIO_BYTES || sniffed !== audioTypeFromKey(key)) {
      await this.removeObjects(jobId);
      throw new AppError(422, 'invalid_audio', total > MAX_AUDIO_BYTES ? 'The recording is larger than 5 MB' : 'The recording is not a supported audio file');
    }
    if (this.jobs.size >= MAX_JOBS) {
      await this.removeObjects(jobId);
      throw unavailable(LOCAL_REASONS.capacity);
    }
    if (!(await this.serviceIsUp())) {
      await this.removeObjects(jobId);
      throw unavailable(LOCAL_REASONS.unreachable);
    }
    this.jobs.set(jobId, { state: 'IN_PROGRESS', expiresAt: Date.now() + (this.local.timeoutSeconds + this.local.resultTtlSeconds) * 1000 });
    void this.run(jobId, key); // not awaited: the browser polls `get`
  }

  async get(jobId: string): Promise<TranscriptionResult> {
    this.sweep();
    const job = this.jobs.get(jobId);
    if (!job) throw new AppError(404, 'transcription_not_found', 'Unknown transcription');
    if (job.state === 'IN_PROGRESS') return { status: 'IN_PROGRESS' };
    // A terminal result is handed over once, then forgotten, like the Amazon provider deleting its job.
    this.jobs.delete(jobId);
    await this.removeObjects(jobId);
    if (job.state === 'COMPLETED') return { status: 'COMPLETED', ...job.transcript };
    if (job.state === 'UNAVAILABLE') throw unavailable(job.reason);
    return { status: 'FAILED' };
  }

  /** Number of remembered jobs. For tests and diagnostics only. */
  jobCount(): number {
    return this.jobs.size;
  }

  private async run(jobId: string, key: string): Promise<void> {
    let outcome: Job;
    try {
      outcome = await this.transcribe(key);
    } catch (err) {
      logger.warn('local transcription failed', { error: describeError(err) });
      outcome = { state: 'FAILED', expiresAt: 0 };
    }
    // The audio is no longer needed once the service has answered, so it is removed now, not at the next poll.
    await this.removeObjects(jobId);
    if (this.jobs.has(jobId)) this.jobs.set(jobId, { ...outcome, expiresAt: Date.now() + this.local.resultTtlSeconds * 1000 });
  }

  private async transcribe(key: string): Promise<Job> {
    const object = await this.s3Client.send(new s3.GetObjectCommand({ Bucket: this.aws.bucket, Key: key }));
    const audio = await object.Body!.transformToByteArray();
    const type = audioTypeFromKey(key)!;
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl()}/transcribe`, {
        method: 'POST',
        headers: { 'content-type': type },
        body: audio as unknown as BodyInit,
        signal: AbortSignal.timeout(this.local.timeoutSeconds * 1000),
      });
    } catch (err) {
      const name = (err as { name?: string }).name;
      const reason = name === 'TimeoutError' || name === 'AbortError' ? LOCAL_REASONS.timeout : LOCAL_REASONS.unreachable;
      return { state: 'UNAVAILABLE', reason, expiresAt: 0 };
    }
    if (res.status === 503) return { state: 'UNAVAILABLE', reason: LOCAL_REASONS.busy, expiresAt: 0 };
    if (!res.ok) {
      logger.warn('local transcription service rejected the audio', { status: res.status });
      return { state: 'FAILED', expiresAt: 0 };
    }
    const body = (await res.json()) as ServiceReply;
    const text = (body.text ?? '').trim().slice(0, MAX_TRANSCRIPT_CHARS);
    // Only languages the intake flow understands. A wider allow-list in the service gives FAILED here until the Portfolio extractor supports them.
    const language = languageFromCode(body.language);
    if (!text || !language) return { state: 'FAILED', expiresAt: 0 };
    const p = body.languageProbability;
    return { state: 'COMPLETED', transcript: { text, language, ...(typeof p === 'number' ? { confidence: p } : {}) }, expiresAt: 0 };
  }

  private baseUrl(): string {
    return this.local.url.replace(/\/+$/, '');
  }

  private async serviceIsUp(): Promise<boolean> {
    try {
      const res = await this.fetchImpl(`${this.baseUrl()}/health`, { signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS) });
      return res.ok;
    } catch {
      return false;
    }
  }

  private sweep(): void {
    const now = Date.now();
    for (const [id, job] of this.jobs) {
      if (job.expiresAt <= now) {
        this.jobs.delete(id);
        void this.removeObjects(id);
      }
    }
  }

  private async findAudio(jobId: string): Promise<string> {
    const listed = await this.s3Client.send(new s3.ListObjectsV2Command({ Bucket: this.aws.bucket, Prefix: jobPrefix(jobId), MaxKeys: 5 }));
    const found = (listed.Contents ?? []).map((o) => o.Key!).find((k) => audioTypeFromKey(k) !== null);
    if (!found) throw new AppError(400, 'audio_missing', 'The recording was not uploaded');
    return found;
  }

  private async removeObjects(jobId: string): Promise<void> {
    try {
      const listed = await this.s3Client.send(new s3.ListObjectsV2Command({ Bucket: this.aws.bucket, Prefix: jobPrefix(jobId), MaxKeys: 10 }));
      const Objects = (listed.Contents ?? []).map((o) => ({ Key: o.Key! }));
      if (Objects.length > 0) await this.s3Client.send(new s3.DeleteObjectsCommand({ Bucket: this.aws.bucket, Delete: { Objects, Quiet: true } }));
    } catch (err) {
      logger.warn('could not delete transcription objects', { error: describeError(err) });
    }
  }
}
