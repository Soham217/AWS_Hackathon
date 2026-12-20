import express = require('express');
import fs = require('fs');
import path = require('path');
import type { Request, RequestHandler, Response } from 'express';
import { createDroneFeedService } from '../services/droneFeedService';
import type { DetectionConfig } from '../utils/config';
import { configDir } from '../utils/config';
import { logger } from '../utils/logger';

export interface DroneFeedRouteOptions {
  coordinatorOnly: RequestHandler;
  detection: DetectionConfig;
}

/** The configured footage, with the demo clip as a fallback when the team has not placed the configured file. */
export function resolveFeedVideo(detection: DetectionConfig, dir: string = configDir()): string | undefined {
  const root = path.resolve(dir, '..');
  const configured = detection.video?.path;
  const candidates = [...(configured ? [path.resolve(root, configured)] : []), path.resolve(root, 'footage', 'demo.mp4')];
  return candidates.find((file) => {
    try {
      return fs.statSync(file).isFile();
    } catch {
      return false;
    }
  });
}

function contentType(file: string): string {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.webm') return 'video/webm';
  if (ext === '.mov') return 'video/quicktime';
  return 'video/mp4';
}

/**
 * The coordinator's "live" drone feed: the existing aerial footage streamed with HTTP range support.
 * `GET /drone-feed` needs the Cognito token and returns a signed short-lived URL; `GET /drone-feed/stream`
 * validates that signature (a video element cannot send the bearer header) and serves byte ranges.
 */
export function droneFeedRoutes(opts: DroneFeedRouteOptions): express.Router {
  const router = express.Router();
  const videoPath = resolveFeedVideo(opts.detection);
  const feed = createDroneFeedService({ videoPath });

  router.get('/drone-feed', opts.coordinatorOnly, (_req: Request, res: Response) => {
    const file = feed.videoPath();
    if (!file) {
      res.status(404).json({ error: { code: 'footage_missing', message: 'No drone footage is configured on this server' } });
      return;
    }
    res.json({ ...feed.issue(), contentType: contentType(file) });
  });

  router.get('/drone-feed/stream', (req: Request, res: Response) => {
    const token = typeof req.query.token === 'string' ? req.query.token : undefined;
    if (!feed.verify(token)) {
      res.status(401).json({ error: { code: 'invalid_feed_token', message: 'This feed link expired, reload the console' } });
      return;
    }
    const file = feed.videoPath();
    if (!file) {
      res.status(404).json({ error: { code: 'footage_missing', message: 'No drone footage is configured on this server' } });
      return;
    }
    const size = fs.statSync(file).size;
    res.setHeader('Content-Type', contentType(file));
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'no-store');
    const range = req.headers.range;
    if (!range) {
      res.setHeader('Content-Length', size);
      if (req.method === 'HEAD') return res.end();
      const stream = fs.createReadStream(file);
      stream.on('error', (err) => { logger.error('drone feed read failed', { error: String(err) }); res.destroy(); });
      return stream.pipe(res);
    }
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    const start = match && match[1] ? Number(match[1]) : 0;
    const requestedEnd = match && match[2] ? Number(match[2]) : size - 1;
    if (!match || start >= size) {
      res.status(416).setHeader('Content-Range', `bytes */${size}`);
      return res.end();
    }
    const end = Math.min(requestedEnd, size - 1);
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
    res.setHeader('Content-Length', end - start + 1);
    if (req.method === 'HEAD') return res.end();
    const stream = fs.createReadStream(file, { start, end });
    stream.on('error', (err) => { logger.error('drone feed read failed', { error: String(err) }); res.destroy(); });
    return stream.pipe(res);
  });

  return router;
}
