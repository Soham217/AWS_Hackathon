import { afterAll, describe, expect, it } from 'vitest';
import ddb = require('@aws-sdk/lib-dynamodb');
import { createCaseService } from '../src/services/caseService';
import { isExpired } from '../src/services/timeoutService';
import { config, docs } from './helpers';

/** Ticket 11: caseTimeoutMinutes comes from config/detection.json and sets both the Case TTL and the timeout. */
const ids: string[] = [];
afterAll(async () => {
  for (const caseId of ids) await docs.send(new ddb.DeleteCommand({ TableName: config.aws.tables.cases, Key: { caseId } }));
});

describe('caseTimeoutMinutes', () => {
  it('sets the Case expiresAt (the DynamoDB TTL and the limit the worker honours)', async () => {
    const svc = createCaseService(docs, config.aws, { ...config.detection, caseTimeoutMinutes: 2 });
    const c = await svc.create({ portfolio: { originalText: 'x', language: 'en', clothing: [], jacketColour: null, backpack: { present: null, colour: null }, heightCue: null, approximateAge: null, hair: null, otherDetails: [] } });
    ids.push(c.caseId);
    const ahead = c.expiresAt - Math.floor(Date.now() / 1000);
    expect(ahead).toBeGreaterThan(115);
    expect(ahead).toBeLessThanOrEqual(120);
    const stored = (await docs.send(new ddb.GetCommand({ TableName: config.aws.tables.cases, Key: { caseId: c.caseId } }))).Item!;
    expect(stored.expiresAt).toBe(c.expiresAt);
  });

  it('decides the timeout per Case from createdAt and the configured minutes', () => {
    const now = Date.parse('2026-01-01T01:00:00Z');
    expect(isExpired({ createdAt: '2026-01-01T00:29:00Z' }, now, 30)).toBe(true);
    expect(isExpired({ createdAt: '2026-01-01T00:31:00Z' }, now, 30)).toBe(false);
    expect(isExpired({ createdAt: '2026-01-01T00:29:00Z' }, now, 45)).toBe(false);
  });
});