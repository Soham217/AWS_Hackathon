import { afterAll, describe, expect, it } from 'vitest';
import crypto = require('crypto');
import s3 = require('@aws-sdk/client-s3');
import { createAwsClients } from '../src/services/awsClients';
import { createAlertService } from '../src/services/alertService';
import { createPhotoService } from '../src/services/photoService';
import { presign } from '../src/utils/presign';
import ddb = require('@aws-sdk/lib-dynamodb');
import { config, docs } from './helpers';

/** Link lifetimes (ticket 11) against the real S3 bucket. */
const clients = createAwsClients(config.aws.region);
const bucket = config.aws.bucket;
const key = `presign-test/${crypto.randomUUID()}.txt`;
const caseId = crypto.randomUUID();
const alertId = crypto.randomUUID().replace(/-/g, '');

afterAll(async () => {
  await clients.s3.send(new s3.DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: [{ Key: key }, { Key: `cases/${caseId}/annotated/x.jpg` }] } }));
  await docs.send(new ddb.DeleteCommand({ TableName: config.aws.tables.matchAlerts, Key: { caseId, alertId } }));
});

const expires = (url: string) => Number(new URL(url).searchParams.get('X-Amz-Expires'));

describe('presign against real S3', () => {
  it('a link works before it expires and the lifetime above the cap is clamped to detection.presignedUrlSeconds', async () => {
    await clients.s3.send(new s3.PutObjectCommand({ Bucket: bucket, Key: key, Body: 'presign-body', ContentType: 'text/plain' }));
    const cap = config.detection.presignedUrlSeconds;
    const { url, expiresInSeconds } = await presign(clients.s3, new s3.GetObjectCommand({ Bucket: bucket, Key: key }), { configuredSeconds: cap, requestedSeconds: 7 * 24 * 3600 });
    expect(expiresInSeconds).toBe(cap);
    expect(expires(url)).toBe(cap);
    const res = await fetch(url);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('presign-body');
  });

  it('a link with a 1 second lifetime answers 403 after 3 seconds', async () => {
    const { url, expiresInSeconds } = await presign(clients.s3, new s3.GetObjectCommand({ Bucket: bucket, Key: key }), { configuredSeconds: config.detection.presignedUrlSeconds, requestedSeconds: 1 });
    expect(expiresInSeconds).toBe(1);
    expect(expires(url)).toBe(1);
    await new Promise((r) => setTimeout(r, 3000));
    const res = await fetch(url);
    expect(res.status).toBe(403);
    expect(await res.text()).toMatch(/Request has expired/);
  });

  it('upload URLs from the photo service carry the configured lifetime', async () => {
    const photos = createPhotoService(clients.s3, config.aws, config.detection);
    const [slot] = await photos.createUploadUrls(caseId, [{ contentType: 'image/jpeg', size: 10 }]);
    expect(expires(slot.url)).toBe(config.detection.presignedUrlSeconds);
  });

  it('alert frame links carry the configured lifetime and report it', async () => {
    await clients.s3.send(new s3.PutObjectCommand({ Bucket: bucket, Key: `cases/${caseId}/annotated/x.jpg`, Body: 'x' }));
    await docs.send(
      new ddb.PutCommand({
        TableName: config.aws.tables.matchAlerts,
        Item: { caseId, alertId, sightingId: 's', matchScore: 80, signals: { descriptionScore: 80, faceSimilarity: null, faceUsed: false }, reasoning: 'r', attributes: [], annotatedFrameKey: `cases/${caseId}/annotated/x.jpg`, frameKey: 'f', videoTimestampSeconds: 0, createdAt: new Date().toISOString(), status: 'pending', expiresAt: Math.floor(Date.now() / 1000) + 3600 },
      }),
    );
    const alerts = await createAlertService(docs, clients.s3, config.aws, config.detection).listForCase(caseId);
    expect(alerts).toHaveLength(1);
    expect(expires(alerts[0].annotatedFrameUrl)).toBe(config.detection.presignedUrlSeconds);
    expect(alerts[0].annotatedFrameUrlExpiresInSeconds).toBe(config.detection.presignedUrlSeconds);
  });

  it('no module outside utils/presign.ts mints a presigned URL', async () => {
    const fs = await import('fs');
    const path = await import('path');
    const root = path.resolve(__dirname, '..', 'src');
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
    const users = walk(root).filter((f) => f.endsWith('.ts') && /getSignedUrl|s3-request-presigner/.test(fs.readFileSync(f, 'utf8')));
    expect(users.map((f) => path.relative(root, f).replace(/\\/g, '/'))).toEqual(['utils/presign.ts']);
  });
});