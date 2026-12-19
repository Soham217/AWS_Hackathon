import express = require('express');
import rateLimit = require('express-rate-limit');
import { createTranscriptionController } from '../controllers/transcriptionController';
import type { RouteDeps } from './index';

/** Voice intake. All anonymous; creating and starting jobs has its own stricter limit because each job costs money. */
export function transcriptionRoutes(deps: RouteDeps): express.Router {
  const router = express.Router();
  const controller = createTranscriptionController(deps.transcription);
  const message = { error: { code: 'rate_limited', message: 'Too many requests, please wait a moment' } };
  const strict = rateLimit.rateLimit({ windowMs: 60_000, limit: deps.transcriptionRateLimitPerMinute, standardHeaders: true, legacyHeaders: false, message });
  // Polling every 2 s is 30 calls a minute, so this is deliberately looser.
  const poll = rateLimit.rateLimit({ windowMs: 60_000, limit: deps.transcriptionRateLimitPerMinute * 24, standardHeaders: true, legacyHeaders: false, message });

  router.post('/transcriptions', strict, controller.create);
  router.post('/transcriptions/:jobId/start', strict, controller.start);
  router.get('/transcriptions/:jobId', poll, controller.get);
  return router;
}
