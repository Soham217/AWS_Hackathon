import s3 = require('@aws-sdk/client-s3');
import type { AwsConfig, DetectionConfig } from '../utils/config';
import { AppError } from '../utils/errors';
import { sniffImageType } from '../utils/imageType';
import type { PhotoType } from '../utils/imageType';
import { presign } from '../utils/presign';
import { MAX_PHOTO_BYTES } from '../utils/validation';

export interface UploadSlot {
  key: string;
  url: string;
  contentType: PhotoType;
}

export interface PhotoService {
  /** One presigned PUT URL per requested photo, under cases/<caseId>/reference/<n>. Nothing is stored yet. */
  createUploadUrls(caseId: string, photos: { contentType: PhotoType; size: number }[]): Promise<UploadSlot[]>;
  /** Checks each uploaded object (size, declared type and magic bytes). Deletes and rejects bad ones. Returns the verified keys. */
  verify(caseId: string, keys: string[]): Promise<string[]>;
  /** Direct server-side upload: receives raw bytes, writes to S3, verifies and returns the key. */
  uploadDirect(caseId: string, index: number, bytes: Buffer, contentType: PhotoType): Promise<string>;
}

export function referenceKey(caseId: string, n: number): string {
  return `cases/${caseId}/reference/${n}`;
}

export function createPhotoService(client: s3.S3Client, aws: AwsConfig, detection: DetectionConfig): PhotoService {
  const Bucket = aws.bucket;

  return {
    async createUploadUrls(caseId, photos) {
      return Promise.all(
        photos.map(async (p, n) => {
          const key = referenceKey(caseId, n);
          const { url } = await presign(client, new s3.PutObjectCommand({ Bucket, Key: key, ContentType: p.contentType, ContentLength: p.size }), {
            configuredSeconds: detection.presignedUrlSeconds,
            signableHeaders: new Set(['content-type', 'content-length']),
          });
          return { key, url, contentType: p.contentType };
        }),
      );
    },

    async verify(caseId, keys) {
      for (const key of keys) {
        let problem: string | null = null;
        try {
          const res = await client.send(new s3.GetObjectCommand({ Bucket, Key: key, Range: 'bytes=0-15' }));
          const head = await res.Body!.transformToByteArray();
          const total = Number(/\/(\d+)$/.exec(res.ContentRange ?? '')?.[1] ?? res.ContentLength ?? 0);
          const sniffed = sniffImageType(head);
          if (total > MAX_PHOTO_BYTES) problem = 'photo is larger than 5 MB';
          else if (!sniffed) problem = 'file is not a JPEG, PNG or WebP image';
          else if (sniffed !== res.ContentType) problem = 'file content does not match its declared type';
        } catch (err) {
          if (err instanceof s3.NoSuchKey) throw new AppError(400, 'photo_missing', 'A photo was not uploaded');
          throw err;
        }
        if (problem) {
          await client.send(new s3.DeleteObjectsCommand({ Bucket, Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true } }));
          throw new AppError(422, 'invalid_photo', `Invalid photo: ${problem}`);
        }
      }
      return keys;
    },

    async uploadDirect(caseId, index, bytes, contentType) {
      if (bytes.length > MAX_PHOTO_BYTES) throw new AppError(422, 'invalid_photo', 'Photo is larger than 5 MB');
      const sniffed = sniffImageType(bytes);
      if (!sniffed) throw new AppError(422, 'invalid_photo', 'File is not a JPEG, PNG or WebP image');
      if (sniffed !== contentType) throw new AppError(422, 'invalid_photo', 'File content does not match declared type');
      const key = referenceKey(caseId, index);
      await client.send(new s3.PutObjectCommand({ Bucket, Key: key, Body: bytes, ContentType: contentType, ContentLength: bytes.length }));
      return key;
    },
  };
}

