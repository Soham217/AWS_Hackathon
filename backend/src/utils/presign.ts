import s3 = require('@aws-sdk/client-s3');
import presigner = require('@aws-sdk/s3-request-presigner');

/** No link handed to a browser or email lives longer than this, whatever the config says (ADR 0002). */
export const MAX_PRESIGN_SECONDS = 24 * 60 * 60;

/**
 * Effective link lifetime in seconds: `requested` (default: the configured value), never above the configured
 * `detection.presignedUrlSeconds` and never above 24 hours. Always at least 1 second.
 */
export function presignLifetime(configuredSeconds: number, requestedSeconds?: number): number {
  const cap = Math.min(Math.max(1, Math.floor(configuredSeconds) || 1), MAX_PRESIGN_SECONDS);
  if (requestedSeconds === undefined || !Number.isFinite(requestedSeconds)) return cap;
  return Math.min(Math.max(1, Math.floor(requestedSeconds)), cap);
}

export interface PresignOptions {
  /** `detection.presignedUrlSeconds`: the cap. */
  configuredSeconds: number;
  /** Shorter lifetime than the cap, for callers that need one. Values above the cap are clamped. */
  requestedSeconds?: number;
  signableHeaders?: Set<string>;
}

export interface Presigned {
  url: string;
  expiresInSeconds: number;
}

/**
 * The only place a presigned S3 link is minted (alert frames, photo and audio uploads, the confirmation email
 * link). Callers must not log the returned `url`.
 */
export async function presign(client: s3.S3Client, command: s3.GetObjectCommand | s3.PutObjectCommand, opts: PresignOptions): Promise<Presigned> {
  const expiresInSeconds = presignLifetime(opts.configuredSeconds, opts.requestedSeconds);
  const url = await presigner.getSignedUrl(client, command as s3.GetObjectCommand, {
    expiresIn: expiresInSeconds,
    ...(opts.signableHeaders ? { signableHeaders: opts.signableHeaders } : {}),
  });
  return { url, expiresInSeconds };
}
