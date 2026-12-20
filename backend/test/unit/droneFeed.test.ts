import { describe, expect, it } from 'vitest';
import fs = require('fs');
import os = require('os');
import path = require('path');
import { createDroneFeedService } from '../../src/services/droneFeedService';
import { resolveFeedVideo } from '../../src/routes/droneFeedRoutes';
import type { DetectionConfig } from '../../src/utils/config';

describe('drone feed signed links', () => {
  it('verifies a fresh token and rejects it after expiry', () => {
    let now = 1000;
    const feed = createDroneFeedService({ videoPath: undefined, ttlSeconds: 60, now: () => now, secret: Buffer.alloc(32, 1) });
    const { streamUrl, expiresInSeconds } = feed.issue();
    expect(expiresInSeconds).toBe(60);
    const token = new URL(streamUrl, 'http://x').searchParams.get('token')!;
    expect(feed.verify(token)).toBe(true);
    now = 1060;
    expect(feed.verify(token)).toBe(false);
  });

  it('rejects a missing or tampered token', () => {
    const feed = createDroneFeedService({ videoPath: undefined, secret: Buffer.alloc(32, 2), now: () => 1000 });
    expect(feed.verify(undefined)).toBe(false);
    expect(feed.verify('1000.forged')).toBe(false);
    const token = new URL(feed.issue().streamUrl, 'http://x').searchParams.get('token')!;
    const [expires, signature] = token.split('.');
    const tampered = `${expires}.${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;
    expect(feed.verify(tampered)).toBe(false);
  });

  it('reports no video when the file does not exist', () => {
    expect(createDroneFeedService({ videoPath: 'does/not/exist.mp4' }).videoPath()).toBeUndefined();
  });
});

describe('resolveFeedVideo', () => {
  it('uses the configured footage, then falls back to footage/demo.mp4', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'safehaven-feed-'));
    fs.mkdirSync(path.join(root, 'footage'));
    fs.writeFileSync(path.join(root, 'footage', 'demo.mp4'), 'not really a video');
    const detection = { video: { path: 'footage/missing.mp4' } } as DetectionConfig;
    expect(resolveFeedVideo(detection, path.join(root, 'config'))).toBe(path.join(root, 'footage', 'demo.mp4'));

    fs.writeFileSync(path.join(root, 'footage', 'real.mp4'), 'still not a video');
    expect(resolveFeedVideo({ video: { path: 'footage/real.mp4' } } as DetectionConfig, path.join(root, 'config'))).toBe(path.join(root, 'footage', 'real.mp4'));
  });
});
