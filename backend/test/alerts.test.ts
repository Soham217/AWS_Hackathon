import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import crypto = require('crypto');
import ddb = require('@aws-sdk/lib-dynamodb');
import s3 = require('@aws-sdk/client-s3');
import { config, coordinatorToken, deleteCase, docs, startApp } from './helpers';
import type { RunningApp } from './helpers';

/**
 * Match Alert endpoints against the real DynamoDB, S3 and Cognito. The alert items are written directly into
 * the real table in the exact shape the Python worker writes them (worker/safehaven_worker/store.py).
 */
let app: RunningApp;
let token: string;
const s3Client = new s3.S3Client({ region: config.aws.region });
const caseIds: string[] = [];
const alertKeys: { caseId: string; alertId: string }[] = [];
const objectKeys: string[] = [];

const portfolio = {
  originalText: 'alerts test',
  language: 'en',
  clothing: [],
  jacketColour: null,
  backpack: { present: null, colour: null },
  heightCue: null,
  approximateAge: null,
  hair: null,
  otherDetails: [],
};

async function seedCase(status: string): Promise<string> {
  const caseId = crypto.randomUUID();
  caseIds.push(caseId);
  await docs.send(
    new ddb.PutCommand({
      TableName: config.aws.tables.cases,
      Item: { caseId, status, createdAt: new Date().toISOString(), language: 'en', portfolio, expiresAt: Math.floor(Date.now() / 1000) + 600 },
    }),
  );
  return caseId;
}

async function seedAlert(caseId: string, matchScore: number, status = 'pending') {
  const alertId = crypto.randomUUID().replace(/-/g, '');
  const annotatedFrameKey = `cases/${caseId}/annotated/${alertId}.jpg`;
  await s3Client.send(new s3.PutObjectCommand({ Bucket: config.aws.bucket, Key: annotatedFrameKey, Body: Buffer.from('jpeg-bytes-for-test'), ContentType: 'image/jpeg' }));
  objectKeys.push(annotatedFrameKey);
  alertKeys.push({ caseId, alertId });
  await docs.send(
    new ddb.PutCommand({
      TableName: config.aws.tables.matchAlerts,
      Item: {
        caseId,
        alertId,
        sightingId: `sight-${matchScore}`,
        matchScore,
        signals: { descriptionScore: matchScore, faceSimilarity: null, faceUsed: false },
        reasoning: `reasoning ${matchScore}`,
        attributes: [{ name: 'jacket colour', expected: 'navy', observed: 'dark blue', match: true }],
        annotatedFrameKey,
        frameKey: `cases/${caseId}/frames/${alertId}.jpg`,
        videoTimestampSeconds: 12.5,
        box: { left: 0.1, top: 0.2, width: 0.3, height: 0.4 },
        capturedAt: '2026-01-01T00:00:00.000Z',
        createdAt: new Date().toISOString(),
        status,
        expiresAt: Math.floor(Date.now() / 1000) + 600,
      },
    }),
  );
  return alertId;
}

async function get(path: string, auth = true) {
  const res = await fetch(app.baseUrl + path, { headers: auth ? { authorization: `Bearer ${token}` } : {} });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : undefined };
}

beforeAll(async () => {
  app = await startApp();
  token = await coordinatorToken();
});

afterAll(async () => {
  await app?.close();
  for (const k of alertKeys) await docs.send(new ddb.DeleteCommand({ TableName: config.aws.tables.matchAlerts, Key: k }));
  for (const Key of objectKeys) await s3Client.send(new s3.DeleteObjectCommand({ Bucket: config.aws.bucket, Key }));
  for (const id of caseIds) await deleteCase(id);
});

describe('GET /api/cases/:id/alerts', () => {
  it('returns the Case alerts ranked by matchScore, each with a presigned frame link that works', async () => {
    const caseId = await seedCase('open');
    await seedAlert(caseId, 72);
    await seedAlert(caseId, 91);
    await seedAlert(caseId, 80, 'dismissed');
    const res = await get(`/api/cases/${caseId}/alerts`);
    expect(res.status).toBe(200);
    expect(res.json.alerts.map((a: { matchScore: number }) => a.matchScore)).toEqual([91, 80, 72]);
    const top = res.json.alerts[0];
    expect(top).toMatchObject({
      caseId,
      status: 'pending',
      signals: { descriptionScore: 91, faceSimilarity: null, faceUsed: false },
      reasoning: 'reasoning 91',
      attributes: [{ name: 'jacket colour', expected: 'navy', observed: 'dark blue', match: true }],
      videoTimestampSeconds: 12.5,
      annotatedFrameUrlExpiresInSeconds: config.detection.presignedUrlSeconds,
    });
    expect(top.annotatedFrameKey).toBeUndefined(); // S3 keys are not exposed
    const url = new URL(top.annotatedFrameUrl);
    expect(url.searchParams.get('X-Amz-Expires')).toBe(String(config.detection.presignedUrlSeconds));
    const frame = await fetch(top.annotatedFrameUrl);
    expect(frame.status).toBe(200);
    expect(await frame.text()).toBe('jpeg-bytes-for-test');
  });

  it('returns an empty list for a Case with no alerts', async () => {
    const caseId = await seedCase('open');
    expect((await get(`/api/cases/${caseId}/alerts`)).json).toEqual({ alerts: [] });
  });

  it('404 for an unknown Case, 400 for a bad id, 401 without sign-in', async () => {
    expect((await get(`/api/cases/${crypto.randomUUID()}/alerts`)).status).toBe(404);
    expect((await get('/api/cases/not-a-uuid/alerts')).status).toBe(400);
    expect((await get(`/api/cases/${crypto.randomUUID()}/alerts`, false)).status).toBe(401);
  });
});

describe('GET /api/alerts', () => {
  it('returns only pending alerts of open Cases, ranked by matchScore', async () => {
    const openA = await seedCase('open');
    const openB = await seedCase('open');
    const closed = await seedCase('closed_found_elsewhere');
    const a1 = await seedAlert(openA, 65);
    const b1 = await seedAlert(openB, 88);
    await seedAlert(openB, 99, 'dismissed');
    await seedAlert(closed, 97);
    const res = await get('/api/alerts');
    expect(res.status).toBe(200);
    const mine = res.json.alerts.filter((a: { caseId: string }) => [openA, openB, closed].includes(a.caseId));
    expect(mine.map((a: { alertId: string }) => a.alertId)).toEqual([b1, a1]);
    const all = res.json.alerts.map((a: { matchScore: number }) => a.matchScore);
    expect(all).toEqual([...all].sort((x: number, y: number) => y - x));
  });

  it('401 without sign-in', async () => {
    expect((await get('/api/alerts', false)).status).toBe(401);
  });
});
