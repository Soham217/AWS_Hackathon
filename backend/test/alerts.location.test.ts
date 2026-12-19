import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import crypto = require('crypto');
import ddb = require('@aws-sdk/lib-dynamodb');
import { config, coordinatorToken, deleteCase, docs, startApp } from './helpers';
import type { RunningApp } from './helpers';

/** Ticket 08: the alert endpoints pass the worker's `location` (or null plus `locationReason`) through. Real DynamoDB. */
let app: RunningApp;
let token: string;
const caseId = crypto.randomUUID();
const alertKeys: { caseId: string; alertId: string }[] = [];

async function seed(extra: Record<string, unknown>, matchScore: number): Promise<string> {
  const alertId = crypto.randomUUID().replace(/-/g, '');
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
        reasoning: 'r',
        attributes: [],
        annotatedFrameKey: `cases/${caseId}/annotated/${alertId}.jpg`,
        frameKey: `cases/${caseId}/frames/${alertId}.jpg`,
        videoTimestampSeconds: 1,
        box: { left: 0.1, top: 0.2, width: 0.3, height: 0.4 },
        capturedAt: '2026-01-01T00:00:00.000Z',
        createdAt: new Date().toISOString(),
        status: 'pending',
        expiresAt: Math.floor(Date.now() / 1000) + 600,
        ...extra,
      },
    }),
  );
  return alertId;
}

beforeAll(async () => {
  app = await startApp();
  token = await coordinatorToken();
  await docs.send(
    new ddb.PutCommand({
      TableName: config.aws.tables.cases,
      Item: { caseId, status: 'open', createdAt: new Date().toISOString(), language: 'en', expiresAt: Math.floor(Date.now() / 1000) + 600 },
    }),
  );
});

afterAll(async () => {
  await app?.close();
  for (const k of alertKeys) await docs.send(new ddb.DeleteCommand({ TableName: config.aws.tables.matchAlerts, Key: k }));
  await deleteCase(caseId);
});

describe('alert location field', () => {
  it('passes location through, and location null with the reason, on both endpoints', async () => {
    const location = { lat: 26.9121234, lng: 75.7880567, errorRadiusMeters: 7.25, droneId: 'drone-1', droneAltitudeMeters: 40, estimatedAt: '2026-01-01T00:00:01.000+00:00' };
    const withLoc = await seed({ location }, 90);
    const without = await seed({ location: null, locationReason: 'Drone drone-1 has no position sample that old' }, 80);
    const legacy = await seed({}, 70); // an alert written before ticket 08

    for (const path of [`/api/cases/${caseId}/alerts`, '/api/alerts']) {
      const res = await fetch(app.baseUrl + path, { headers: { authorization: `Bearer ${token}` } });
      expect(res.status).toBe(200);
      const alerts = ((await res.json()) as { alerts: Record<string, unknown>[] }).alerts.filter((a) => a.caseId === caseId);
      const byId = (id: string) => alerts.find((a) => a.alertId === id);
      expect(byId(withLoc)?.location).toEqual(location);
      expect(byId(withLoc)?.locationReason).toBeUndefined();
      expect(byId(without)?.location).toBeNull();
      expect(byId(without)?.locationReason).toBe('Drone drone-1 has no position sample that old');
      expect(byId(legacy)?.location).toBeNull();
    }
  });
});
