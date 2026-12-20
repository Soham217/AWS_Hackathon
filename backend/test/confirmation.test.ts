import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import crypto = require('crypto');
import http = require('http');
import ddb = require('@aws-sdk/lib-dynamodb');
import s3 = require('@aws-sdk/client-s3');
import rekognition = require('@aws-sdk/client-rekognition');
import presigner = require('@aws-sdk/s3-request-presigner');
import sesv2 = require('@aws-sdk/client-sesv2');
import { createApp } from '../src/app';
import { createAwsClients } from '../src/services/awsClients';
import { createAnnouncementService } from '../src/services/announcementService';
import { createLlmProvider } from '../src/services/llm';
import type { CaseService } from '../src/services/caseService';
import { confirmedFrameKey, linkSeconds } from '../src/services/confirmationHandler';
import type { ConfirmationOutcome } from '../src/services/confirmationHandler';
import { createDeletionService } from '../src/services/deletionService';
import { buildConfirmationMessage } from '../src/services/confirmationMessage';
import { createSesParentNotifier, createSnsSecurityNotifier } from '../src/services/notifiers';
import type { FleetSimulator } from '../src/services/fleetSimulator';
import { config, coordinatorToken, docs } from './helpers';

/**
 * Ticket 10 against the real S3, DynamoDB, Rekognition, SNS and Polly. Bedrock (Nova 2 Lite) and SES are written
 * in full; their tests skip with the exact service error while the account blocks them.
 */
const clients = createAwsClients(config.aws.region);
const llm = createLlmProvider(config.detection);
const bucket = config.aws.bucket;
const created: string[] = [];
const collectionPrefix = config.aws.rekognitionCollectionPrefix;

const portfolio = {
  originalText: 'confirmation test',
  language: 'en' as const,
  clothing: [{ item: 'sweater', colour: 'red' }],
  jacketColour: 'blue',
  backpack: { present: true, colour: 'green' },
  heightCue: 'about 4 feet',
  approximateAge: '6 years',
  hair: 'short black hair',
  otherDetails: ['white shoes'],
};

const caseItem = (caseId: string, status: string) => ({
  caseId,
  status,
  createdAt: new Date().toISOString(),
  closedAt: new Date().toISOString(),
  language: 'en',
  zone: 'main-gate',
  lastSeen: { lat: 26.9138, lng: 75.7895 },
  parentEmail: 'parent-test@example.com',
  photoKeys: [`cases/${caseId}/reference/1`],
  faceCollectionId: `${collectionPrefix}${caseId}`, // recorded by the worker when it builds the collection
  uploadTokenHash: 'a'.repeat(64),
  dismissedSightings: new Set(['s1']),
  portfolio,
  expiresAt: Math.floor(Date.now() / 1000) + 3600,
});

async function put(key: string, body: string) {
  await clients.s3.send(new s3.PutObjectCommand({ Bucket: bucket, Key: key, Body: Buffer.from(body), ContentType: 'image/jpeg' }));
}

async function listKeys(prefix: string): Promise<string[]> {
  const res = await clients.s3.send(new s3.ListObjectsV2Command({ Bucket: bucket, Prefix: prefix }));
  return (res.Contents ?? []).map((o) => o.Key!);
}

async function collectionExists(caseId: string): Promise<boolean> {
  try {
    await clients.rekognition.send(new rekognition.ListFacesCommand({ CollectionId: `${collectionPrefix}${caseId}`, MaxResults: 1 }));
    return true;
  } catch (err) {
    if (err instanceof rekognition.ResourceNotFoundException) return false;
    throw err;
  }
}

async function queryCount(table: string, caseId: string): Promise<number> {
  const res = await docs.send(new ddb.QueryCommand({ TableName: table, KeyConditionExpression: 'caseId = :c', ExpressionAttributeValues: { ':c': caseId }, Select: 'COUNT' }));
  return res.Count ?? 0;
}

/** Seeds S3 objects, a Rekognition collection and rows for one Case. `annotated` is the alert's frame. */
async function seedData(caseId: string, alertId: string, extraObjects = 0) {
  const keys = [`cases/${caseId}/reference/1`, `cases/${caseId}/frames/1700000000000.jpg`, `cases/${caseId}/crops/1700000000000-s1.jpg`, `cases/${caseId}/annotated/${alertId}.jpg`];
  for (let i = 0; i < extraObjects; i++) keys.push(`cases/${caseId}/frames/${1700000001000 + i}.jpg`);
  for (const k of keys) await put(k, `bytes of ${k}`);
  await clients.rekognition.send(new rekognition.CreateCollectionCommand({ CollectionId: `${collectionPrefix}${caseId}` }));
  for (const sid of ['s1', 's2', 's3']) {
    await docs.send(new ddb.PutCommand({ TableName: config.aws.tables.sightings, Item: { caseId, sightingId: sid, firstSeen: 'x', expiresAt: Math.floor(Date.now() / 1000) + 3600 } }));
  }
  await docs.send(
    new ddb.PutCommand({
      TableName: config.aws.tables.matchAlerts,
      Item: {
        caseId,
        alertId,
        sightingId: 's1',
        matchScore: 84,
        signals: { descriptionScore: 84, faceSimilarity: null, faceUsed: false },
        reasoning: 'confirmation test',
        attributes: [],
        annotatedFrameKey: `cases/${caseId}/annotated/${alertId}.jpg`,
        frameKey: `cases/${caseId}/frames/1700000000000.jpg`,
        videoTimestampSeconds: 1,
        capturedAt: new Date().toISOString(),
        location: { lat: 26.9141, lng: 75.7893, errorRadiusMeters: 7, droneId: 'drone-1', droneAltitudeMeters: 30, estimatedAt: new Date().toISOString() },
        createdAt: new Date().toISOString(),
        status: 'pending',
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      },
    }),
  );
  return keys;
}

async function cleanupCase(caseId: string) {
  for (const prefix of [`cases/${caseId}/`, `confirmed/${caseId}/`]) {
    const keys = await listKeys(prefix);
    if (keys.length) await clients.s3.send(new s3.DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: keys.map((Key) => ({ Key })) } }));
  }
  await clients.rekognition.send(new rekognition.DeleteCollectionCommand({ CollectionId: `${collectionPrefix}${caseId}` })).catch(() => undefined);
  for (const [table, sk] of [[config.aws.tables.sightings, 'sightingId'], [config.aws.tables.matchAlerts, 'alertId']] as const) {
    const rows = await docs.send(new ddb.QueryCommand({ TableName: table, KeyConditionExpression: 'caseId = :c', ExpressionAttributeValues: { ':c': caseId } }));
    for (const r of rows.Items ?? []) await docs.send(new ddb.DeleteCommand({ TableName: table, Key: { caseId, [sk]: r[sk] } }));
  }
  // Volunteer missions dispatched for this Case (and their copied match frame).
  if (config.aws.tables.volunteers) {
    const rows = await docs.send(
      new ddb.ScanCommand({ TableName: config.aws.tables.volunteers, FilterExpression: 'caseId = :c', ExpressionAttributeValues: { ':c': caseId } }),
    );
    for (const r of rows.Items ?? []) {
      if (typeof r.frameKey === 'string') await clients.s3.send(new s3.DeleteObjectCommand({ Bucket: bucket, Key: r.frameKey }));
      await docs.send(new ddb.DeleteCommand({ TableName: config.aws.tables.volunteers, Key: { pk: r.pk, sk: r.sk } }));
    }
  }
  await docs.send(new ddb.DeleteCommand({ TableName: config.aws.tables.cases, Key: { caseId } }));
}

afterAll(async () => {
  for (const id of created) await cleanupCase(id);
  await docs.send(new ddb.DeleteCommand({ TableName: config.aws.tables.drones, Key: { droneId: 'drone-1' } }));
});

describe('deletion service (real S3, DynamoDB, Rekognition)', () => {
  it('deletes a paginated S3 prefix, the collection and the rows, and leaves a tombstone without personal data', async () => {
    const caseId = crypto.randomUUID();
    created.push(caseId);
    const alertId = 'a1b2c3d4e5f6';
    await seedData(caseId, alertId, 5); // 9 objects
    await docs.send(new ddb.PutCommand({ TableName: config.aws.tables.cases, Item: caseItem(caseId, 'confirmed') }));
    expect(await collectionExists(caseId)).toBe(true);

    let pages = 0;
    const s3c = new s3.S3Client({ region: config.aws.region });
    s3c.middlewareStack.add((next, ctx) => async (args) => {
      if (ctx.commandName === 'ListObjectsV2Command') pages++;
      return next(args);
    }, { step: 'initialize' });
    const deletion = createDeletionService({ docs, s3: s3c, rekognition: clients.rekognition }, config.aws, { listPageSize: 2 });

    const first = await deletion.deleteCase(caseId, 'confirmed');
    expect(first).toMatchObject({ ok: true, s3: { status: 'ok', deletedObjects: 9 }, collection: { status: 'ok', deleted: true }, sightings: { status: 'ok', deletedRows: 3 }, matchAlerts: { status: 'ok', deletedRows: 1 }, tombstone: { status: 'ok' } });
    expect(pages).toBeGreaterThanOrEqual(5); // 9 objects at 2 per page

    expect(await listKeys(`cases/${caseId}/`)).toEqual([]);
    expect(await collectionExists(caseId)).toBe(false);
    expect(await queryCount(config.aws.tables.sightings, caseId)).toBe(0);
    expect(await queryCount(config.aws.tables.matchAlerts, caseId)).toBe(0);

    const item = (await docs.send(new ddb.GetCommand({ TableName: config.aws.tables.cases, Key: { caseId }, ConsistentRead: true }))).Item!;
    expect(Object.keys(item).sort()).toEqual(['caseId', 'confirmedAt', 'expiresAt', 'status']);
    expect(item.status).toBe('confirmed');
    const secondsAhead = (item.expiresAt as number) - Math.floor(Date.now() / 1000);
    expect(secondsAhead).toBeGreaterThan(86_400 - 120);
    expect(secondsAhead).toBeLessThanOrEqual(86_400);

    // Idempotent: a second run succeeds, deletes nothing and keeps the original confirmedAt.
    const second = await deletion.deleteCase(caseId, 'confirmed');
    expect(second).toMatchObject({ ok: true, s3: { deletedObjects: 0 }, collection: { deleted: false }, sightings: { deletedRows: 0 }, matchAlerts: { deletedRows: 0 } });
    const again = (await docs.send(new ddb.GetCommand({ TableName: config.aws.tables.cases, Key: { caseId }, ConsistentRead: true }))).Item!;
    expect(again.confirmedAt).toBe(item.confirmedAt);
  });

  it('refuses to delete the data of an open Case', async () => {
    const caseId = crypto.randomUUID();
    created.push(caseId);
    await docs.send(new ddb.PutCommand({ TableName: config.aws.tables.cases, Item: caseItem(caseId, 'open') }));
    await put(`cases/${caseId}/frames/1.jpg`, 'x');
    const deletion = createDeletionService({ docs, s3: clients.s3, rekognition: clients.rekognition }, config.aws);
    await expect(deletion.deleteCase(caseId, 'timed_out')).rejects.toThrow(/open Case/);
    expect(await listKeys(`cases/${caseId}/`)).toHaveLength(1);
    const item = (await docs.send(new ddb.GetCommand({ TableName: config.aws.tables.cases, Key: { caseId } }))).Item!;
    expect(item.portfolio).toBeTruthy();
  });

  it('a tombstoned Case is never listed as open, so the worker (which scans status = open) writes nothing for it', async () => {
    const caseId = crypto.randomUUID();
    created.push(caseId);
    await docs.send(new ddb.PutCommand({ TableName: config.aws.tables.cases, Item: caseItem(caseId, 'timed_out') }));
    const deletion = createDeletionService({ docs, s3: clients.s3, rekognition: clients.rekognition }, config.aws);
    await deletion.deleteCase(caseId, 'timed_out');
    const cases = createApp({ config }).locals.cases as CaseService;
    expect((await cases.listOpen()).map((c) => c.caseId)).not.toContain(caseId);
  });
});

describe('Confirmation building blocks', () => {
  it('the confirmed frame is copied, readable through a presigned link, and the link lifetime is capped at 24 hours', async () => {
    const caseId = crypto.randomUUID();
    created.push(caseId);
    await put(`cases/${caseId}/annotated/x.jpg`, 'annotated-frame-bytes');
    await clients.s3.send(
      new s3.CopyObjectCommand({ Bucket: bucket, Key: confirmedFrameKey(caseId), CopySource: `${bucket}/cases/${caseId}/annotated/x.jpg`, MetadataDirective: 'REPLACE', ContentType: 'image/jpeg' }),
    );
    const head = await clients.s3.send(new s3.HeadObjectCommand({ Bucket: bucket, Key: confirmedFrameKey(caseId) }));
    expect(head.ServerSideEncryption).toBe('aws:kms');
    const url = await presigner.getSignedUrl(clients.s3, new s3.GetObjectCommand({ Bucket: bucket, Key: confirmedFrameKey(caseId) }), { expiresIn: linkSeconds(config.detection) });
    expect(new URL(url).searchParams.get('X-Amz-Expires')).toBe(String(config.detection.presignedUrlSeconds));
    const res = await fetch(url);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('annotated-frame-bytes');
    expect(linkSeconds({ presignedUrlSeconds: 999_999 })).toBe(86_400);
  });

  it('Polly speaks a fixed Hindi sentence as mp3 with the configured voice', async () => {
    const svc = createAnnouncementService(llm, clients.polly, config.aws, config.detection);
    const audio = await svc.speak('एक बच्चा मिल गया है। कृपया माता-पिता कार्यक्रम के कर्मचारियों से संपर्क करें।');
    expect(audio.mimeType).toBe('audio/mpeg');
    expect(audio.voiceId).toBe(config.detection.pollyVoice);
    const bytes = Buffer.from(audio.audioBase64, 'base64');
    expect(bytes.length).toBeGreaterThan(2000);
    const isMp3 = bytes.subarray(0, 3).toString('latin1') === 'ID3' || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
    expect(isMp3).toBe(true);
  });

  it('the configured model provider composes a Hindi announcement from the Portfolio', async (ctx) => {
    const svc = createAnnouncementService(llm, clients.polly, config.aws, config.detection);
    const result = await svc.announce({ portfolio, zoneLabelHi: 'मुख्य द्वार' });
    if (result.status === 'failed') {
      console.log(`BLOCKED (${result.stage}): ${result.error}`);
      ctx.skip(`blocked: ${result.error}`);
      return;
    }
    expect(result.text).toMatch(/[\u0900-\u097F]/);
    expect(Buffer.from(result.audioBase64, 'base64').length).toBeGreaterThan(2000);
  });

  it('SNS publish to the real topic returns a MessageId', async () => {
    const message = buildConfirmationMessage({ caseId: 'test-case', portfolio, zoneLabel: { en: 'Main Gate', hi: 'मुख्य द्वार' }, location: null, matchScore: 80, confirmedAt: new Date(), frameUrl: 'https://example.com/frame', frameUrlSeconds: 900 });
    const res = await createSnsSecurityNotifier(clients.sns, config.aws.snsTopicArn).notify({ ...message, subject: 'SafeHaven Aerial TEST: automated test, ignore' });
    expect(res.messageId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('SES SendEmail to the Parent (blocked while the account is in the sandbox with no verified identity)', async (ctx) => {
    // Never reaches a real person: example.com addresses, and SES rejects unverified identities before sending.
    const notifier = createSesParentNotifier(clients.ses, config.detection.notifications.sesSenderEmail || 'safehaven-test@example.com');
    const message = buildConfirmationMessage({ caseId: 'test-case', portfolio, matchScore: 80, confirmedAt: new Date() });
    try {
      const res = await notifier.notify('parent-test@example.com', message);
      expect(res.messageId).toBeTruthy();
    } catch (err) {
      expect(err).toBeInstanceOf(sesv2.SESv2ServiceException);
      const text = `${(err as Error).name}: ${(err as Error).message}`;
      console.log(`BLOCKED (SES): ${text}`);
      ctx.skip(`blocked: ${text}`);
    }
  });
});

describe('Confirmation through the API (real AWS)', () => {
  let server: http.Server;
  let baseUrl: string;
  let token: string;
  let fleet: FleetSimulator;
  let cases: CaseService;

  beforeAll(async () => {
    const app = createApp({ config }); // the real ConfirmationHandler
    fleet = app.locals.fleet as FleetSimulator;
    cases = app.locals.cases as CaseService;
    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    token = await coordinatorToken();
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
  });

  const post = async (path: string, body?: unknown) => {
    const res = await fetch(baseUrl + path, { method: 'POST', headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };

  async function newOpenCase(): Promise<{ caseId: string; alertId: string }> {
    const c = await cases.create({ portfolio, zone: 'main-gate', lastSeen: { lat: 26.9138, lng: 75.7895 }, parentEmail: 'parent-test@example.com', uploadTokenHash: 'b'.repeat(64) });
    created.push(c.caseId);
    await cases.setPhotoKeys(c.caseId, [`cases/${c.caseId}/reference/1`]);
    const alertId = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
    await seedData(c.caseId, alertId);
    return { caseId: c.caseId, alertId };
  }

  async function waitForTombstone(caseId: string) {
    for (let i = 0; i < 60; i++) {
      const item = (await docs.send(new ddb.GetCommand({ TableName: config.aws.tables.cases, Key: { caseId }, ConsistentRead: true }))).Item;
      if (item && !item.portfolio && !(await collectionExists(caseId)) && (await listKeys(`cases/${caseId}/`)).length === 0) return item;
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error('Case was not deleted in time');
  }

  it('confirm: emails attempted per channel, announcement reported, frame kept, Drone back on patrol, data deleted, tombstone only', async () => {
    const { caseId, alertId } = await newOpenCase();
    expect(fleet.getDrones()[0]).toMatchObject({ state: 'dispatched', assignedCaseId: caseId });

    const res = await post(`/api/alerts/${caseId}/${alertId}/confirm`);
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ caseId, alertId, status: 'confirmed' });
    const outcome = res.json.outcome as ConfirmationOutcome;
    expect(res.json.outcomeError).toBeUndefined();

    // Security email goes through the real SNS topic.
    expect(outcome.emails.security.status).toBe('sent');
    expect((outcome.emails.security as { messageId: string }).messageId).toMatch(/^[0-9a-f-]{36}$/);
    // Parent email: SES sender is not configured (or SES rejects while in the sandbox); never a silent success.
    if (config.detection.notifications.sesSenderEmail === '') {
      expect(outcome.emails.parent).toEqual({ status: 'skipped', reason: 'skipped: sender not configured' });
    } else {
      expect(['sent', 'failed']).toContain(outcome.emails.parent.status);
    }
    // Announcement: real audio when the model provider works, otherwise the real error and no invented text.
    if (outcome.announcement.status === 'ok') {
      expect(outcome.announcement.text).toMatch(/[\u0900-\u097F]/);
      expect(outcome.announcement.mimeType).toBe('audio/mpeg');
      expect(Buffer.from(outcome.announcement.audioBase64, 'base64').length).toBeGreaterThan(2000);
    } else {
      console.log(`announcement blocked (${outcome.announcement.stage}): ${outcome.announcement.error}`);
      expect(outcome.announcement.stage).toBe('compose');
      expect(outcome.announcement.error.length).toBeGreaterThan(10);
      expect(outcome.announcement).not.toHaveProperty('audioBase64');
      expect(outcome.announcement.text).toBeUndefined();
    }
    // Confirmed frame kept 24h, everything else gone.
    expect(outcome.confirmedFrame).toEqual({ status: 'kept', linkExpiresInSeconds: linkSeconds(config.detection) });
    // The volunteer response team got the mission, with the frame copied out of the Case prefix.
    expect(outcome.volunteer).toMatchObject({ status: 'dispatched' });
    const mission = (await docs.send(new ddb.GetCommand({ TableName: config.aws.tables.volunteers!, Key: { pk: 'MISSION', sk: (outcome.volunteer as { missionId: string }).missionId }, ConsistentRead: true }))).Item!;
    expect(mission).toMatchObject({ caseId, alertId, status: 'dispatched', matchScore: 84 });
    expect(await listKeys(`volunteer/${mission.missionId}/`)).toEqual([mission.frameKey]);
    expect(await listKeys(`confirmed/${caseId}/`)).toEqual([confirmedFrameKey(caseId)]);
    expect(outcome.deletion).toMatchObject({ ok: true, s3: { status: 'ok', deletedObjects: 4 }, collection: { deleted: true }, sightings: { deletedRows: 3 }, matchAlerts: { deletedRows: 1 }, tombstone: { status: 'ok' } });
    expect(await listKeys(`cases/${caseId}/`)).toEqual([]);
    expect(await collectionExists(caseId)).toBe(false);
    expect(await queryCount(config.aws.tables.sightings, caseId)).toBe(0);
    expect(await queryCount(config.aws.tables.matchAlerts, caseId)).toBe(0);
    const item = (await docs.send(new ddb.GetCommand({ TableName: config.aws.tables.cases, Key: { caseId }, ConsistentRead: true }))).Item!;
    expect(Object.keys(item).sort()).toEqual(['caseId', 'confirmedAt', 'expiresAt', 'status']);

    // The Drone was released by the close event and flies back to patrol.
    expect(fleet.getDrones()[0]).toMatchObject({ state: 'returning', assignedCaseId: null });
    for (let i = 0; i < 400 && fleet.getDrones()[0].state !== 'patrolling'; i++) fleet.tick(10);
    expect(fleet.getDrones()[0].state).toBe('patrolling');
  });

  it.each([
    ['found_elsewhere', 'closed_found_elsewhere'],
    ['timed_out', 'timed_out'],
  ])('a Case ending as %s deletes its data, sends nothing and keeps no frame', async (how, status) => {
    const { caseId } = await newOpenCase();
    if (how === 'found_elsewhere') expect((await post(`/api/cases/${caseId}/close`, { reason: 'found_elsewhere' })).status).toBe(200);
    else await cases.close(caseId, 'timed_out');
    const item = await waitForTombstone(caseId);
    expect(Object.keys(item).sort()).toEqual(['caseId', 'closedAt', 'expiresAt', 'status']);
    expect(item.status).toBe(status);
    expect(await listKeys(`confirmed/${caseId}/`)).toEqual([]);
    expect(await queryCount(config.aws.tables.sightings, caseId)).toBe(0);
    expect(await queryCount(config.aws.tables.matchAlerts, caseId)).toBe(0);
  });
});
