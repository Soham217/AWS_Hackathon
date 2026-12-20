import express = require('express');
import rateLimit = require('express-rate-limit');
import { createPhotoController } from '../controllers/photoController';
import { createZoneController } from '../controllers/zoneController';
import type { RouteDeps } from './index';

/** Parent intake extras: the zone list and reference photo uploads. All anonymous. */
export function parentIntakeRoutes(deps: RouteDeps): express.Router {
  const router = express.Router();
  const photos = createPhotoController(deps.cases, deps.photos);
  const zones = createZoneController(deps.zones);
  const limiter = rateLimit.rateLimit({
    windowMs: 60_000,
    limit: deps.parentRateLimitPerMinute * 3,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: { code: 'rate_limited', message: 'Too many requests, please wait a moment' } },
  });

  router.get('/zones', zones.list);
  router.post('/cases/:id/photos/upload-urls', limiter, photos.uploadUrls);
  router.post('/cases/:id/photos/complete', limiter, photos.complete);
  router.post('/cases/:id/photos/upload', limiter, photos.uploadMiddleware, photos.uploadDirect);
  return router;
}
