import zod = require('zod');
import { AppError } from './errors';
import { AUDIO_TYPES, MAX_AUDIO_BYTES } from './audioType';
import { PHOTO_TYPES } from './imageType';
import { portfolioSchema } from '../services/portfolioSchema';

const { z } = zod;

export const MAX_DESCRIPTION_CHARS = 2000;

export const MAX_PHOTOS = 5;
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

/** Body of POST /cases/extract: text in, structured Portfolio out, nothing stored. */
export const extractSchema = z
  .object({
    description: z.string().trim().min(1).max(MAX_DESCRIPTION_CHARS),
    languageHint: z.enum(['en', 'hi']).optional(),
  })
  .strict();

/**
 * Body of POST /cases. Either a reviewed `portfolio` (the normal Parent flow) or a `description`
 * to extract and store in one step (ticket 02 behaviour).
 */
export const createCaseSchema = z
  .object({
    description: z.string().trim().min(1).max(MAX_DESCRIPTION_CHARS).optional(),
    languageHint: z.enum(['en', 'hi']).optional(),
    portfolio: portfolioSchema.optional(),
    zone: z.string().trim().min(1).max(64).optional(),
    lastSeen: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).strict().optional(),
    parentEmail: z.string().trim().max(254).email().optional(),
  })
  .strict()
  .refine((b) => b.description !== undefined || b.portfolio !== undefined, { message: 'description or portfolio is required' });

export const caseIdSchema = z.string().uuid();

/** Match Alert ids are 32 hex characters written by the worker (uuid4().hex). */
export const alertIdSchema = z.string().regex(/^[A-Za-z0-9-]{8,64}$/, 'must be 8-64 letters, digits or dashes');

/** Optional body of POST /cases/:id/close. `found_elsewhere` is the only manual reason. */
export const closeCaseSchema = z.object({ reason: z.enum(['found_elsewhere']).optional() }).strict();

export const uploadUrlsSchema = z
  .object({
    photos: z
      .array(z.object({ contentType: z.enum(PHOTO_TYPES), size: z.number().int().min(1).max(MAX_PHOTO_BYTES) }).strict())
      .min(1)
      .max(MAX_PHOTOS),
  })
  .strict();

export const completePhotosSchema = z.object({ keys: z.array(z.string().max(100)).min(1).max(MAX_PHOTOS) }).strict();

/** Body of POST /transcriptions: the recording the browser is about to upload. Container type and size only. */
export const transcriptionUploadSchema = z
  .object({ contentType: z.enum(AUDIO_TYPES), size: z.number().int().min(1).max(MAX_AUDIO_BYTES) })
  .strict();

/** Transcription job ids: 'safehaven-' plus 32 hex characters (128 random bits). */
export const transcriptionJobIdSchema = z.string().regex(/^safehaven-[0-9a-f]{32}$/, 'must be a transcription id');

/** The Parent's upload token travels in this header. */
export const UPLOAD_TOKEN_HEADER = 'x-upload-token';

/** Parses untrusted input at the trust boundary; throws a 400 AppError listing the problems. */
export function parseOrThrow<T>(schema: zod.ZodType<T>, input: unknown, what: string): T {
  const r = schema.safeParse(input);
  if (!r.success) {
    const issues = r.error.issues.map((i) => `${i.path.join('.') || what}: ${i.message}`).join('; ');
    throw new AppError(400, 'invalid_request', `Invalid ${what}: ${issues}`);
  }
  return r.data;
}
