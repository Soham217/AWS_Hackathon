import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import crypto = require('crypto');
import http = require('http');
import ddb = require('@aws-sdk/lib-dynamodb');
import s3 = require('@aws-sdk/client-s3');
import { createApp } from '../src/app';
import type { CaseService } from '../src/services/caseService';
import type { CaseEvents } from '../src/services/caseEvents';
import type { ConfirmationHandler } from '../src/services/confirmationHandler';
import type { FleetSimulator } from '../src/services/fleetSimulator';
import type { TimeoutService } from '../src/services/timeoutService';
import { config, coordinatorToken, deleteCase, docs, getStoredCase } from './helpers';

/**
 * Ticket 09 against the real Cognito, DynamoDB and S3. Cases are created through the real case service,
 * Match Alerts are written in the shape the Python worker writes them. The Confirmation handler is the
 * ticket 10 extension point; the test supplies a recording implementation of that interface.
 */
let server: http.Server;
let baseUrl: string;
let token: string;
let fleet: FleetSimulator;
let cases: CaseService;
let caseEvents: CaseEvents;
let timeouts: TimeoutService;
const confirmed: { caseId: string; alertId: string }[] = [];
const handler: ConfirmationHandler = { onConfirmed: async (e) => void confirmed.push(e) };

const caseIds: string[] = [];
const alertKeys: { caseId: string; alertId: string }[] = [];
const objectKeys: string[] = [];
const s3Client = new s3.S3Client({ region: config.aws.region });

const portfolio = {
  originalText: 'decisions test',
  language: 'en' as const,
  clothing: [],
  jacketColour: null,
  backpack: { present: null, colour: null },
  heightCue: null,
  approximateAge: null,
  hair: null,
  otherDetails: [],
};

interface Reply {
  error: { code: string };
  decidedBy: string;
  decidedAt: string;
  status: string;
}

async function post(path: string, body?: unknown, withToken = true) {
  const res = await fetch(baseUrl + path, {
    method: 'POST',
    headers: { ...(withToken ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: (await res.json()) as Reply };
}

async function newCase(): Promise<string> {
  const c = await cases.create({ portfolio, lastSeen: { lat: 26.9138, lng: 75.7895 } });
  caseIds.push(c.caseId);
  return c.caseId;
}

async function seedAlert(caseId: string, matchScore = 80, sightingId = `s-${crypto.randomUUID()}`): Promise<{ alertId: string; sightingId: string }> {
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
        sightingId,
        matchScore,
        signals: { descriptionScore: matchScore, faceSimilarity: null, faceUsed: false },
        reasoning: 'decisions test',
        attributes: [],
        annotatedFrameKey,
        frameKey: `cases/${caseId}/frames/${alertId}.jpg`,
        videoTimestampSeconds: 1,
        createdAt: new Date().toISOString(),
        status: 'pending',
        expiresAt: Math.floor(Date.now() / 1000) + 600,
      },
    }),
  );
  return { alertId, sightingId };
}

async function storedAlert(caseId: string, alertId: string) {
  const res = await docs.send(new ddb.GetCommand({ TableName: config.aws.tables.matchAlerts, Key: { caseId, alertId }, ConsistentRead: true }));
  return res.Item!;
}

beforeAll(async () => {
  const app = createApp({ config, confirmationHandler: handler });
  fleet = app.locals.fleet as FleetSimulator;
  cases = app.locals.cases as CaseService;
  caseEvents = app.locals.caseEvents as CaseEvents;
  timeouts = app.locals.timeouts as TimeoutService;
  server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  token = await coordinatorToken();
});

afterAll(async () => {
  timeouts.stop();
  await fleet.stop();
  await new Promise<void>((r) => server.close(() => r()));
  await Promise.all(caseIds.map(deleteCase));
  await Promise.all(alertKeys.map((Key) => docs.send(new ddb.DeleteCommand({ TableName: config.aws.tables.matchAlerts, Key }))));
  await Promise.all(objectKeys.map((Key) => s3Client.send(new s3.DeleteObjectCommand({ Bucket: config.aws.bucket, Key }))));
  await docs.send(new ddb.DeleteCommand({ TableName: config.aws.tables.drones, Key: { droneId: 'drone-1' } }));
});

// Only one Drone exists: close what a test left open so the next test gets the Drone.
afterEach(async () => {
  for (const id of caseIds) await cases.close(id, 'closed_found_elsewhere').catch(() => undefined);
  await new Promise((r) => setTimeout(r, 300));
});

describe('deciding a Match Alert', () => {
  it('requires a Central Coordinator sign-in', async () => {
    const id = crypto.randomUUID();
    expect((await post(`/api/alerts/${id}/abcdef12/dismiss`, undefined, false)).status).toBe(401);
    expect((await post(`/api/alerts/${id}/abcdef12/confirm`, undefined, false)).status).toBe(401);
  });

  it('returns 404 for unknown ids and 400 for malformed ones', async () => {
    const caseId = await newCase();
    expect((await post(`/api/alerts/${crypto.randomUUID()}/abcdef12/dismiss`)).status).toBe(404);
    const missing = await post(`/api/alerts/${caseId}/abcdef12/confirm`);
    expect(missing.status).toBe(404);
    expect(missing.json.error.code).toBe('alert_not_found');
    expect((await post(`/api/alerts/not-a-uuid/abcdef12/dismiss`)).status).toBe(400);
    expect((await post(`/api/alerts/${caseId}/x/dismiss`)).status).toBe(400);
  });

  it('dismiss keeps the Case open, writes the Sighting marker and the Drone keeps scanning; a second dismiss is 409', async () => {
    const caseId = await newCase();
    const { alertId, sightingId } = await seedAlert(caseId);

    const res = await post(`/api/alerts/${caseId}/${alertId}/dismiss`);
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ caseId, alertId, status: 'dismissed' });
    expect(res.json.decidedBy).toBeTruthy();
    expect(Number.isNaN(Date.parse(res.json.decidedAt))).toBe(false);

    const alert = await storedAlert(caseId, alertId);
    expect(alert).toMatchObject({ status: 'dismissed', decidedBy: res.json.decidedBy, decidedAt: res.json.decidedAt });

    const stored = await getStoredCase(caseId);
    expect(stored?.status).toBe('open');
    expect(stored?.closedAt).toBeUndefined();
    expect(stored?.dismissedSightings).toBeInstanceOf(Set);
    expect([...(stored?.dismissedSightings as Set<string>)]).toEqual([sightingId]);
    expect(fleet.getDrones()[0]).toMatchObject({ state: 'dispatched', assignedCaseId: caseId });

    const again = await post(`/api/alerts/${caseId}/${alertId}/dismiss`);
    expect(again.status).toBe(409);
    expect(again.json.error.code).toBe('alert_not_pending');
    expect((await post(`/api/alerts/${caseId}/${alertId}/confirm`)).status).toBe(409);

    // The API shows the Case's marker as an array.
    const viaApi = await fetch(`${baseUrl}/api/cases/${caseId}`, { headers: { authorization: `Bearer ${token}` } });
    expect(((await viaApi.json()) as { dismissedSightings: string[] }).dismissedSightings).toEqual([sightingId]);
  });

  it('a second dismissal on the same Case adds to the marker set', async () => {
    const caseId = await newCase();
    const a = await seedAlert(caseId, 70);
    const b = await seedAlert(caseId, 90);
    expect((await post(`/api/alerts/${caseId}/${a.alertId}/dismiss`)).status).toBe(200);
    expect((await post(`/api/alerts/${caseId}/${b.alertId}/dismiss`)).status).toBe(200);
    const stored = await getStoredCase(caseId);
    expect([...(stored?.dismissedSightings as Set<string>)].sort()).toEqual([a.sightingId, b.sightingId].sort());
  });

  it('confirm closes the Case as confirmed, releases the Drone and calls the Confirmation handler once', async () => {
    const caseId = await newCase();
    const { alertId } = await seedAlert(caseId);
    expect(fleet.getDrones()[0]).toMatchObject({ state: 'dispatched', assignedCaseId: caseId });

    const res = await post(`/api/alerts/${caseId}/${alertId}/confirm`);
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ caseId, alertId, status: 'confirmed' });

    expect(await storedAlert(caseId, alertId)).toMatchObject({ status: 'confirmed', decidedBy: res.json.decidedBy });
    const stored = await getStoredCase(caseId);
    expect(stored?.status).toBe('confirmed');
    expect(stored?.closedAt).toBeTruthy();
    await new Promise((r) => setTimeout(r, 200)); // the close event runs the listeners asynchronously
    expect(fleet.getDrones()[0]).toMatchObject({ state: 'returning', assignedCaseId: null });
    expect(confirmed).toEqual([{ caseId, alertId }]);

    // Case is no longer open: any further decision is 409 and the handler is not called again.
    const second = await post(`/api/alerts/${caseId}/${alertId}/confirm`);
    expect(second.status).toBe(409);
    expect(confirmed).toHaveLength(1);
  });

  it('refuses to decide an alert of a Case that is no longer open (409)', async () => {
    const caseId = await newCase();
    const { alertId } = await seedAlert(caseId);
    expect((await post(`/api/cases/${caseId}/close`, { reason: 'found_elsewhere' })).status).toBe(200);
    const res = await post(`/api/alerts/${caseId}/${alertId}/dismiss`);
    expect(res.status).toBe(409);
    expect(res.json.error.code).toBe('case_not_open');
    // Ticket 10 deletes a closed Case's rows (asynchronously), so the alert is either still pending or already gone. It is never decided.
    expect([undefined, 'pending']).toContain((await storedAlert(caseId, alertId))?.status);
  });

  it('concurrent confirm and dismiss on one alert: exactly one succeeds', async () => {
    for (let round = 0; round < 3; round++) {
      const caseId = await newCase();
      const { alertId } = await seedAlert(caseId);
      const [c, d] = await Promise.all([post(`/api/alerts/${caseId}/${alertId}/confirm`), post(`/api/alerts/${caseId}/${alertId}/dismiss`)]);
      expect([c.status, d.status].sort()).toEqual([200, 409]);
      const alert = await storedAlert(caseId, alertId);
      const stored = await getStoredCase(caseId);
      if (c.status === 200) {
        expect(alert.status).toBe('confirmed');
        expect(stored?.status).toBe('confirmed');
        expect(stored?.dismissedSightings).toBeUndefined();
      } else {
        expect(alert.status).toBe('dismissed');
        expect(stored?.status).toBe('open');
      }
    }
  });

  it('GET /api/alerts?includeDecided=true lists pending first, then decided alerts with their decision', async () => {
    const caseId = await newCase();
    const high = await seedAlert(caseId, 95);
    const low = await seedAlert(caseId, 60);
    expect((await post(`/api/alerts/${caseId}/${high.alertId}/dismiss`)).status).toBe(200);
    const get = async (q: string) =>
      ((await (await fetch(`${baseUrl}/api/alerts${q}`, { headers: { authorization: `Bearer ${token}` } })).json()) as { alerts: { caseId: string; alertId: string; status: string; decidedAt?: string }[] }).alerts.filter((a) => a.caseId === caseId);
    expect((await get('')).map((a) => a.alertId)).toEqual([low.alertId]);
    const all = await get('?includeDecided=true');
    expect(all.map((a) => a.alertId)).toEqual([low.alertId, high.alertId]);
    expect(all[1]).toMatchObject({ status: 'dismissed' });
    expect(all[1].decidedAt).toBeTruthy();
  });
});

describe('closing a Case without a Confirmation', () => {
  it('manual close with reason found_elsewhere sets closed_found_elsewhere; a second close is 409', async () => {
    const caseId = await newCase();
    const res = await post(`/api/cases/${caseId}/close`, { reason: 'found_elsewhere' });
    expect(res.status).toBe(200);
    expect(res.json.status).toBe('closed_found_elsewhere');
    expect((await getStoredCase(caseId))?.status).toBe('closed_found_elsewhere');
    expect((await post(`/api/cases/${caseId}/close`, { reason: 'found_elsewhere' })).status).toBe(409);
  });

  it('rejects an unknown reason with 400 and leaves the Case open', async () => {
    const caseId = await newCase();
    expect((await post(`/api/cases/${caseId}/close`, { reason: 'bored' })).status).toBe(400);
    expect((await getStoredCase(caseId))?.status).toBe('open');
  });
});

describe('automatic timeout', () => {
  it('closes an expired open Case as timed_out, fires the close event, and leaves a fresh Case open', async () => {
    const fresh = await newCase();
    const expired = crypto.randomUUID();
    caseIds.push(expired);
    const old = new Date(Date.now() - (config.detection.caseTimeoutMinutes + 1) * 60_000).toISOString();
    await docs.send(
      new ddb.PutCommand({
        TableName: config.aws.tables.cases,
        // expiresAt stays in the future: the timeout must come from createdAt, not from DynamoDB TTL.
        Item: { caseId: expired, status: 'open', createdAt: old, language: 'en', portfolio, expiresAt: Math.floor(Date.now() / 1000) + 600 },
      }),
    );
    const events: string[] = [];
    caseEvents.onClosed((c) => void events.push(`${c.caseId}:${c.status}`));

    const closed = await timeouts.runOnce();
    expect(closed).toContain(expired);
    expect(closed).not.toContain(fresh);
    const stored = await getStoredCase(expired);
    expect(stored?.status).toBe('timed_out');
    expect(stored?.closedAt).toBeTruthy();
    expect((await getStoredCase(fresh))?.status).toBe('open');
    expect(events).toContain(`${expired}:timed_out`);

    expect(await timeouts.runOnce()).not.toContain(expired); // already closed: nothing to do
  });

  it('start() runs the check on the configured interval and stop() ends it', async () => {
    const expired = crypto.randomUUID();
    caseIds.push(expired);
    const old = new Date(Date.now() - (config.detection.caseTimeoutMinutes + 1) * 60_000).toISOString();
    await docs.send(
      new ddb.PutCommand({
        TableName: config.aws.tables.cases,
        Item: { caseId: expired, status: 'open', createdAt: old, language: 'en', portfolio, expiresAt: Math.floor(Date.now() / 1000) + 600 },
      }),
    );
    const { createTimeoutService } = await import('../src/services/timeoutService');
    const svc = createTimeoutService(cases, { ...config.detection, timeouts: { checkSeconds: 0.5 } });
    svc.start();
    try {
      const deadline = Date.now() + 15_000;
      while (Date.now() < deadline && (await getStoredCase(expired))?.status !== 'timed_out') await new Promise((r) => setTimeout(r, 300));
      expect((await getStoredCase(expired))?.status).toBe('timed_out');
    } finally {
      svc.stop();
    }
  });
});
