import type { Request, Response } from 'express';
import type { TranscriptionProvider } from '../services/transcriptionProvider';
import { parseOrThrow, transcriptionJobIdSchema, transcriptionUploadSchema } from '../utils/validation';

/**
 * Anonymous voice description calls. The job id is 128 random bits and is the only capability needed;
 * audio and transcript never pass through the API, and neither is logged.
 */
export function createTranscriptionController(provider: TranscriptionProvider) {
  const jobId = (req: Request) => parseOrThrow(transcriptionJobIdSchema, req.params.jobId, 'transcription id');

  return {
    async create(req: Request, res: Response) {
      const body = parseOrThrow(transcriptionUploadSchema, req.body, 'recording');
      const ticket = await provider.createUpload(body.contentType, body.size);
      res.status(201).json({ jobId: ticket.jobId, uploadUrl: ticket.uploadUrl });
    },

    /** Called after the browser has PUT the audio. Checks the file, then starts the Transcribe job. */
    async start(req: Request, res: Response) {
      await provider.start(jobId(req));
      res.status(202).json({ status: 'IN_PROGRESS' });
    },

    async get(req: Request, res: Response) {
      res.json(await provider.get(jobId(req)));
    },
  };
}
