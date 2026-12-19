import crypto = require('crypto');
import s3 = require('@aws-sdk/client-s3');
import transcribe = require('@aws-sdk/client-transcribe');
import type { AwsConfig, DetectionConfig } from '../utils/config';
import { AUDIO_EXTENSIONS, MAX_AUDIO_BYTES, audioTypeFromKey, sniffAudioType } from '../utils/audioType';
import type { AudioType } from '../utils/audioType';
import { AppError, describeError } from '../utils/errors';
import { logger } from '../utils/logger';
import { presign } from '../utils/presign';

export interface Transcript {
  text: string;
  language: 'en' | 'hi';
  /** 0 to 1, the language identification score when Transcribe reports it. */
  confidence?: number;
}

export interface UploadTicket {
  /** Unguessable. Doubles as the Transcribe job name. */
  jobId: string;
  uploadUrl: string;
  contentType: AudioType;
}

export type TranscriptionResult = { status: 'IN_PROGRESS' } | { status: 'FAILED' } | ({ status: 'COMPLETED' } & Transcript);

/**
 * Turns a Parent's spoken audio into text plus the detected language. One seam, three steps:
 * the browser PUTs the audio straight to a temporary private key, `start` begins a batch job, `get` reports it.
 * Audio and transcript are deleted as soon as a COMPLETED or FAILED result has been read.
 */
export interface TranscriptionProvider {
  createUpload(contentType: AudioType, size: number): Promise<UploadTicket>;
  start(jobId: string): Promise<void>;
  get(jobId: string): Promise<TranscriptionResult>;
}

/** Job ids are `safehaven-` plus 128 random bits in hex. The same string names the Transcribe job and the S3 prefix. */
export const JOB_ID_PATTERN = /^safehaven-[0-9a-f]{32}$/;

export function newJobId(): string {
  return `safehaven-${crypto.randomBytes(16).toString('hex')}`;
}

export const audioKey = (jobId: string, contentType: AudioType) => `${prefix(jobId)}0.${AUDIO_EXTENSIONS[contentType]}`;
export const outputKey = (jobId: string) => `${prefix(jobId)}out.json`;
const prefix = (jobId: string) => `transcribe/${jobId.slice('safehaven-'.length)}/`;

/** Languages Transcribe may pick between. Hindi and Indian English only, which also improves accuracy. */
export const LANGUAGE_OPTIONS: transcribe.LanguageCode[] = ['hi-IN', 'en-IN'];

export function languageFromCode(code: string | undefined): 'en' | 'hi' | null {
  if (!code) return null;
  if (code.startsWith('hi')) return 'hi';
  if (code.startsWith('en')) return 'en';
  return null;
}

const MAX_TRANSCRIPT_CHARS = 2000;

function unavailable(): AppError {
  return new AppError(503, 'transcription_unavailable', 'Voice input is not available right now. Please type the description.');
}

/** Used when `transcription.enabled` is false. Typed descriptions are the supported channel. */
export class NotConfiguredTranscriptionProvider implements TranscriptionProvider {
  async createUpload(): Promise<UploadTicket> {
    throw unavailable();
  }
  async start(): Promise<void> {
    throw unavailable();
  }
  async get(): Promise<TranscriptionResult> {
    throw unavailable();
  }
}

function isSubscriptionError(err: unknown): boolean {
  const name = (err as { name?: string } | null)?.name;
  return name === 'SubscriptionRequiredException' || name === 'OptInRequired';
}

export class AmazonTranscribeProvider implements TranscriptionProvider {
  constructor(
    private readonly s3Client: s3.S3Client,
    private readonly transcribeClient: transcribe.TranscribeClient,
    private readonly aws: AwsConfig,
    private readonly detection: DetectionConfig,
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
    const key = await this.findAudio(jobId);
    const head = await this.s3Client.send(new s3.GetObjectCommand({ Bucket: this.aws.bucket, Key: key, Range: 'bytes=0-15' }));
    const bytes = await head.Body!.transformToByteArray();
    const total = Number(/\/(\d+)$/.exec(head.ContentRange ?? '')?.[1] ?? head.ContentLength ?? 0);
    const sniffed = sniffAudioType(bytes);
    if (total > MAX_AUDIO_BYTES || sniffed !== audioTypeFromKey(key)) {
      await this.removeObjects(jobId);
      throw new AppError(422, 'invalid_audio', total > MAX_AUDIO_BYTES ? 'The recording is larger than 5 MB' : 'The recording is not a supported audio file');
    }
    try {
      await this.transcribeClient.send(
        new transcribe.StartTranscriptionJobCommand({
          TranscriptionJobName: jobId,
          Media: { MediaFileUri: `s3://${this.aws.bucket}/${key}` },
          IdentifyLanguage: true,
          LanguageOptions: LANGUAGE_OPTIONS,
          OutputBucketName: this.aws.bucket,
          OutputKey: outputKey(jobId),
          ...(this.aws.kmsKeyArn ? { OutputEncryptionKMSKeyId: this.aws.kmsKeyArn } : {}),
        }),
      );
    } catch (err) {
      if (isSubscriptionError(err)) {
        await this.removeObjects(jobId);
        throw unavailable();
      }
      if ((err as { name?: string }).name === 'ConflictException') return; // already started: idempotent
      throw err;
    }
  }

  async get(jobId: string): Promise<TranscriptionResult> {
    let job: transcribe.TranscriptionJob | undefined;
    try {
      job = (await this.transcribeClient.send(new transcribe.GetTranscriptionJobCommand({ TranscriptionJobName: jobId }))).TranscriptionJob;
    } catch (err) {
      if (isSubscriptionError(err)) throw unavailable();
      const name = (err as { name?: string }).name;
      if (name === 'NotFoundException' || name === 'BadRequestException') throw new AppError(404, 'transcription_not_found', 'Unknown transcription');
      throw err;
    }
    const status = job?.TranscriptionJobStatus;
    if (status === 'COMPLETED') {
      const result = await this.readTranscript(jobId, job!);
      await this.cleanup(jobId);
      return result;
    }
    if (status === 'FAILED') {
      logger.warn('transcription job failed');
      await this.cleanup(jobId);
      return { status: 'FAILED' };
    }
    return { status: 'IN_PROGRESS' };
  }

  private async findAudio(jobId: string): Promise<string> {
    const listed = await this.s3Client.send(new s3.ListObjectsV2Command({ Bucket: this.aws.bucket, Prefix: prefix(jobId), MaxKeys: 5 }));
    const found = (listed.Contents ?? []).map((o) => o.Key!).find((k) => audioTypeFromKey(k) !== null && !k.endsWith('out.json'));
    if (!found) throw new AppError(400, 'audio_missing', 'The recording was not uploaded');
    return found;
  }

  private async readTranscript(jobId: string, job: transcribe.TranscriptionJob): Promise<TranscriptionResult> {
    const res = await this.s3Client.send(new s3.GetObjectCommand({ Bucket: this.aws.bucket, Key: outputKey(jobId) }));
    const doc = JSON.parse(await res.Body!.transformToString()) as { results?: { transcripts?: { transcript?: string }[] } };
    const text = (doc.results?.transcripts?.[0]?.transcript ?? '').trim().slice(0, MAX_TRANSCRIPT_CHARS);
    const language = languageFromCode(job.LanguageCode);
    if (!text || !language) return { status: 'FAILED' };
    const score = job.IdentifiedLanguageScore;
    return { status: 'COMPLETED', text, language, ...(score !== undefined ? { confidence: score } : {}) };
  }

  /** Data minimisation: audio and transcript are removed once read. The bucket lifecycle (24 h) is the backstop. */
  private async cleanup(jobId: string): Promise<void> {
    await this.removeObjects(jobId);
    try {
      await this.transcribeClient.send(new transcribe.DeleteTranscriptionJobCommand({ TranscriptionJobName: jobId }));
    } catch (err) {
      logger.warn('could not delete transcription job', { error: describeError(err) });
    }
  }

  private async removeObjects(jobId: string): Promise<void> {
    try {
      const listed = await this.s3Client.send(new s3.ListObjectsV2Command({ Bucket: this.aws.bucket, Prefix: prefix(jobId), MaxKeys: 10 }));
      const Objects = (listed.Contents ?? []).map((o) => ({ Key: o.Key! }));
      if (Objects.length > 0) await this.s3Client.send(new s3.DeleteObjectsCommand({ Bucket: this.aws.bucket, Delete: { Objects, Quiet: true } }));
    } catch (err) {
      logger.warn('could not delete transcription objects', { error: describeError(err) });
    }
  }
}

export function createTranscriptionProvider(
  clients: { s3: s3.S3Client; transcribe: transcribe.TranscribeClient },
  aws: AwsConfig,
  detection: DetectionConfig,
): TranscriptionProvider {
  if (!detection.transcription.enabled) return new NotConfiguredTranscriptionProvider();
  return new AmazonTranscribeProvider(clients.s3, clients.transcribe, aws, detection);
}
