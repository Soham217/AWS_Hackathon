import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import crypto = require('crypto');
import http = require('http');
import ddb = require('@aws-sdk/lib-dynamodb');
import s3 = require('@aws-sdk/client-s3');
import rekognition = require('@aws-sdk/client-rekognition');
import { createApp } from '../src/app';
import { createAwsClients } from '../src/services/awsClients';
import type { AuditEntry } from '../src/services/auditService';
import type { CaseService } from '../src/services/caseService';
import type { ConfirmationOutcome } from '../src/services/confirmationHandler';
import { confirmedFrameKey } from '../src/services/confirmationHandler';
import type { FleetSimulator } from '../src/services/fleetSimulator';
import { createTimeoutService } from '../src/services/timeoutService';
import { config, coordinatorToken, docs } from './helpers';

/**
 * Ticket 11: two or more open Cases are independent. Items are created directly in the real DynamoDB, S3 and
 * Rekognition; the API then acts on one Case and the other must be untouched.
 */
const clients = createAwsClients(config.aws.region);
const bucket = config.aws.bucket;
const prefix = config.aws.rekognitionCollectionPrefix;
const caseIds: string[] = [];

const portfolio = (colour: string) => ({
  originalText: `multicase ${colour}`,
  language: 'en' as const,
  clothing: [{ item: 'sweater', colour }],
  jacketColour: null,
  backpack: { present: false, colour: null },
  heightCue: null,
  approximateAge: '6 years',
  hair: null,
  otherDetails: [],
});

let server: http.Server;
let baseUrl: string;
let token: string;
let cases: CaseService;
let fleet: FleetSimulator;
let audit: { list(caseId: string): Promise<AuditEntry[]> };

const call = async (method: string, path: string) => {
  const res = await fetch(baseUrl + path, { method, headers: { authorization: `Bearer ${token}` } });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
};
const count = async (table: string, caseId: string) =>
  (await docs.send(new ddb.QueryCommand({ TableName: table, KeyConditionExpression: 'caseId = :c', ExpressionAttributeValues: { ':c': caseId }, Select: 'COUNT', ConsistentRead: true }))).Count ?? 0;
const keys = async (p: string) => ((await clients.s3.send(new s3.ListObjectsV2Command({ Bucket: bucket, Prefix: p }))).Contents ?? []).map((o) => o.Key!);
const collectionExists = async (caseId: string) => {
  try {
    await clients.rekognition.send(new rekognition.ListFacesCommand({ CollectionId: `${prefix}${caseId}`, MaxResults: 1 }));
    return true;
  } catch (err) {
    if (err instanceof rekognition.ResourceNotFoundException) return false;
    throw err;
  }
};
const getCase = async (caseId: string) => (await docs.send(new ddb.GetCommand({ TableName: config.aws.tables.cases, Key: { caseId }, ConsistentRead: true }))).Item;
async function waitFor<T>(fn: () => Promise<T | undefined | false>, ms = 30_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 400));
  }
}

interface Seeded {
  caseId: string;
  alertId: string;
  sightingIds: string[];
  objects: string[];
}

/** An open Case with S3 objects, a face collection, three Sightings and one pending Match Alert of its own. */
async function seedCase(colour: string, opts: { createdAt?: string } = {}): Promise<Seeded> {
  const created = opts.createdAt
    ? undefined
    : await cases.create({ portfolio: portfolio(colour), zone: 'main-gate', lastSeen: { lat: 26.9138, lng: 75.7895 }, uploadTokenHash: 'd'.repeat(64) });
  const caseId = created?.caseId ?? crypto.randomUUID();
  caseIds.push(caseId);
  if (!created) {
    await docs.send(new ddb.PutCommand({ TableName: config.aws.tables.cases, Item: { caseId, status: 'open', createdAt: opts.createdAt, language: 'en', portfolio: portfolio(colour), expiresAt: Math.floor(Date.now() / 1000) + 3600 } }));
  }
  const alertId = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  const objects = [`cases/${caseId}/frames/1700000000000.jpg`, `cases/${caseId}/crops/1700000000000-s1.jpg`, `cases/${caseId}/annotated/${alertId}.jpg`];
  for (const Key of objects) await clients.s3.send(new s3.PutObjectCommand({ Bucket: bucket, Key, Body: Buffer.from(`bytes ${Key}`), ContentType: 'image/jpeg' }));
  await clients.rekognition.send(new rekognition.CreateCollectionCommand({ CollectionId: `${prefix}${caseId}` }));
  const sightingIds = ['s1', 's2', 's3'];
  for (const sightingId of sightingIds) {
    await docs.send(new ddb.PutCommand({ TableName: config.aws.tables.sightings, Item: { caseId, sightingId, firstSeen: 'x', expiresAt: Math.floor(Date.now() / 1000) + 3600 } }));
  }
  await docs.send(
    new ddb.PutCommand({
      TableName: config.aws.tables.matchAlerts,
      Item: { caseId, alertId, sightingId: 's1', matchScore: 85, signals: { descriptionScore: 85, faceSimilarity: null, faceUsed: false }, reasoning: 'multicase', attributes: [], annotatedFrameKey: objects[2], frameKey: objects[0], videoTimestampSeconds: 1, capturedAt: new Date().toISOString(), location: null, createdAt: new Date().toISOString(), status: 'pending', expiresAt: Math.floor(Date.now() / 1000) + 3600 },
    }),
  );
  return { caseId, alertId, sightingIds, objects };
}

/** Everything that belongs to the Case is still exactly as seeded. */
async function expectIntact(s: Seeded, colour: string) {
  const item = (await getCase(s.caseId))!;
  expect(item.status).toBe('open');
  expect((item.portfolio as { clothing: { colour: string }[] }).clothing[0].colour).toBe(colour);
  expect((await keys(`cases/${s.caseId}/`)).sort()).toEqual([...s.objects].sort());
  expect(await collectionExists(s.caseId)).toBe(true);
  expect(await count(config.aws.tables.sightings, s.caseId)).toBe(3);
  expect(await count(config.aws.tables.matchAlerts, s.caseId)).toBe(1);
}

beforeAll(async () => {
  const app = createApp({ config });
  cases = app.locals.cases as CaseService;
  fleet = app.locals.fleet as FleetSimulator;
  audit = app.locals.audit;
  server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  token = await coordinatorToken();
});

afterAll(async () => {
  await new Promise((r) => server.close(r));
  for (const caseId of caseIds) {
    for (const p of [`cases/${caseId}/`, `confirmed/${caseId}/`]) {
      const k = await keys(p);
      if (k.length) await clients.s3.send(new s3.DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: k.map((Key) => ({ Key })) } }));
    }
    await clients.rekognition.send(new rekognition.DeleteCollectionCommand({ CollectionId: `${prefix}${caseId}` })).catch(() => undefined);
    for (const [table, sk] of [[config.aws.tables.sightings, 'sightingId'], [config.aws.tables.matchAlerts, 'alertId']] as const) {
      const rows = await docs.send(new ddb.QueryCommand({ TableName: table, KeyConditionExpression: 'caseId = :c', ExpressionAttributeValues: { ':c': caseId } }));
      for (const r of rows.Items ?? []) await docs.send(new ddb.DeleteCommand({ TableName: table, Key: { caseId, [sk]: r[sk] } }));
    }
    for (const e of await audit.list(caseId)) {
      await docs.send(new ddb.DeleteCommand({ TableName: config.aws.tables.auditLog, Key: { caseId, 'timestamp#eventId': `${e.timestamp}#${e.eventId}` } }));
    }
    await docs.send(new ddb.DeleteCommand({ TableName: config.aws.tables.cases, Key: { caseId } }));
  }
  await docs.send(new ddb.DeleteCommand({ TableName: config.aws.tables.drones, Key: { droneId: 'drone-1' } }));
});

describe('two open Cases are independent (real AWS)', () => {
  it('confirming Case A deletes only A: B stays open with its rows, objects, face collection and alert', async () => {
    const a = await seedCase('red');
    const b = await seedCase('green');
    expect(a.caseId).not.toBe(b.caseId);

    // Each Case sees only its own alert in the queue.
    const queue = (await call('GET', '/api/alerts')).json.alerts as { caseId: string; alertId: string }[];
    expect(queue.filter((x) => x.caseId === a.caseId).map((x) => x.alertId)).toEqual([a.alertId]);
    expect(queue.filter((x) => x.caseId === b.caseId).map((x) => x.alertId)).toEqual([b.alertId]);

    const res = await call('POST', `/api/alerts/${a.caseId}/${a.alertId}/confirm`);
    expect(res.status).toBe(200);
    const outcome = res.json.outcome as ConfirmationOutcome;
    expect(outcome.deletion).toMatchObject({ ok: true, s3: { deletedObjects: 3 }, sightings: { deletedRows: 3 }, matchAlerts: { deletedRows: 1 }, collection: { deleted: true } });

    // A is gone (tombstone only).
    expect(Object.keys((await getCase(a.caseId))!).sort()).toEqual(['caseId', 'confirmedAt', 'expiresAt', 'status']);
    expect(await keys(`cases/${a.caseId}/`)).toEqual([]);
    expect(await collectionExists(a.caseId)).toBe(false);

    // B is untouched and still open.
    await expectIntact(b, 'green');
    const stillOpen = ((await call('GET', '/api/cases')).json.cases as { caseId: string }[]).map((c) => c.caseId);
    expect(stillOpen).toContain(b.caseId);
    expect(stillOpen).not.toContain(a.caseId);
    const alertsB = (await call('GET', `/api/cases/${b.caseId}/alerts`)).json.alerts as { alertId: string; status: string }[];
    expect(alertsB).toMatchObject([{ alertId: b.alertId, status: 'pending' }]);

    // The one Drone served A; it now serves B, which waited (fleet rule: one Case per Drone, K nearest free Drones).
    expect(fleet.getDrones()[0].assignedCaseId).toBe(b.caseId);

    // Only A's confirmed frame was kept; B's audit trail has no deletion.
    expect(await keys(`confirmed/${a.caseId}/`)).toEqual([confirmedFrameKey(a.caseId)]);
    expect((await audit.list(b.caseId)).map((e) => e.action)).not.toContain('case_data_deleted');
    expect((await audit.list(a.caseId)).map((e) => e.action)).toEqual(expect.arrayContaining(['alert_confirmed', 'notification_sent', 'case_data_deleted']));

    // Dismissing B's alert affects B only, and leaves B open.
    expect((await call('POST', `/api/alerts/${b.caseId}/${b.alertId}/dismiss`)).status).toBe(200);
    const itemB = (await getCase(b.caseId))!;
    expect(itemB.status).toBe('open');
    expect([...(itemB.dismissedSightings as Set<string>)]).toEqual(['s1']);
    expect(await count(config.aws.tables.sightings, b.caseId)).toBe(3);
    expect((await getCase(a.caseId))!.dismissedSightings).toBeUndefined();

    // Closing B deletes B and leaves A's kept frame alone.
    expect((await call('POST', `/api/cases/${b.caseId}/close`)).status).toBe(200);
    await waitFor(async () => !(await getCase(b.caseId))?.portfolio && (await keys(`cases/${b.caseId}/`)).length === 0);
    expect(await keys(`confirmed/${a.caseId}/`)).toEqual([confirmedFrameKey(a.caseId)]);
  });

  it('dismissing a Match Alert of Case A leaves Case B (same Sighting id) open and its alert pending', async () => {
    const a = await seedCase('red');
    const b = await seedCase('blue');
    expect((await call('POST', `/api/alerts/${a.caseId}/${a.alertId}/dismiss`)).status).toBe(200);
    expect((await getCase(a.caseId))!.status).toBe('open');
    expect((await getCase(b.caseId))!.dismissedSightings).toBeUndefined(); // sighting s1 is dismissed for A only
    await expectIntact(b, 'blue');
    expect((await call('GET', `/api/cases/${b.caseId}/alerts`)).json.alerts).toMatchObject([{ status: 'pending' }]);
    expect(((await call('GET', `/api/cases/${a.caseId}/alerts`)).json.alerts as { status: string }[])[0].status).toBe('dismissed');
  });

  it('the timeout is per Case: an old Case times out, a newer one stays open', async () => {
    const old = await seedCase('red', { createdAt: new Date(Date.now() - 3 * 3_600_000).toISOString() });
    const fresh = await seedCase('blue');
    const mine = new Set([old.caseId, fresh.caseId]);
    const scoped = { ...cases, listOpen: async () => (await cases.listOpen()).filter((c) => mine.has(c.caseId)), close: cases.close, get: cases.get } as CaseService;
    const closed = await createTimeoutService(scoped, config.detection).runOnce();
    expect(closed).toEqual([old.caseId]);
    await waitFor(async () => !(await getCase(old.caseId))?.portfolio && (await keys(`cases/${old.caseId}/`)).length === 0);
    expect((await getCase(old.caseId))!.status).toBe('timed_out');
    await expectIntact(fresh, 'blue');
  });
});