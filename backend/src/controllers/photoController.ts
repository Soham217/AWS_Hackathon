import multer = require('multer');
import type { Request, Response } from 'express';
import type { CaseService } from '../services/caseService';
import type { PhotoService } from '../services/photoService';
import { AppError } from '../utils/errors';
import { logger } from '../utils/logger';
import { caseIdSchema, completePhotosSchema, parseOrThrow, UPLOAD_TOKEN_HEADER, uploadUrlsSchema } from '../utils/validation';
import { MAX_PHOTO_BYTES, MAX_PHOTOS } from '../utils/validation';
import { PHOTO_TYPES } from '../utils/imageType';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PHOTO_BYTES, files: MAX_PHOTOS },
});

/** Parent photo calls. Each needs the Case's upload token (header x-upload-token). Photo bytes never pass through the API. */
export function createPhotoController(cases: CaseService, photos: PhotoService) {
  async function authorised(req: Request) {
    const caseId = parseOrThrow(caseIdSchema, req.params.id, 'case id');
    const token = req.header(UPLOAD_TOKEN_HEADER);
    await cases.getForParent(caseId, token);
    return caseId;
  }

  return {
    async uploadUrls(req: Request, res: Response) {
      const caseId = await authorised(req);
      const body = parseOrThrow(uploadUrlsSchema, req.body, 'photos');
      res.json({ uploads: await photos.createUploadUrls(caseId, body.photos) });
    },

    /** Direct upload: browser posts photo bytes through the backend (avoids S3 CORS). */
    uploadMiddleware: upload.array('photos', MAX_PHOTOS),

    async uploadDirect(req: Request, res: Response) {
      const caseId = await authorised(req);
      const files = req.files as Express.Multer.File[] | undefined;
      if (!files || files.length === 0) throw new AppError(400, 'invalid_request', 'No photos provided');
      const keys: string[] = [];
      for (const [i, file] of files.entries()) {
        if (!PHOTO_TYPES.includes(file.mimetype as typeof PHOTO_TYPES[number])) {
          throw new AppError(422, 'invalid_photo', `Photo ${i + 1}: unsupported type ${file.mimetype}`);
        }
        const key = await photos.uploadDirect(caseId, i, file.buffer, file.mimetype as typeof PHOTO_TYPES[number]);
        keys.push(key);
      }
      await cases.setPhotoKeys(caseId, keys);
      logger.info('photos uploaded directly', { caseId, count: keys.length });
      res.json({ photoKeys: keys });
    },

    /** Called after the browser has PUT the files. Verifies them, then records their keys on the Case. */
    async complete(req: Request, res: Response) {
      const caseId = await authorised(req);
      const body = parseOrThrow(completePhotosSchema, req.body, 'photos');
      const prefix = `cases/${caseId}/reference/`;
      const own = body.keys.every((k) => k.startsWith(prefix) && /^\d$/.test(k.slice(prefix.length)));
      if (!own || new Set(body.keys).size !== body.keys.length) throw new AppError(400, 'invalid_request', 'Invalid photos: keys do not belong to this Case');
      const verified = await photos.verify(caseId, body.keys);
      await cases.setPhotoKeys(caseId, verified);
      logger.info('photos stored', { caseId, count: verified.length });
      res.json({ photoKeys: verified });
    },
  };
}
