import type { Request, Response } from 'express';
import type { CaseService } from '../services/caseService';
import type { PhotoService } from '../services/photoService';
import { AppError } from '../utils/errors';
import { logger } from '../utils/logger';
import { caseIdSchema, completePhotosSchema, parseOrThrow, UPLOAD_TOKEN_HEADER, uploadUrlsSchema } from '../utils/validation';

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
