import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import crypto = require('crypto');
import http = require('http');
import ddb = require('@aws-sdk/lib-dynamodb');
import { createApp } from '../src/app';
import { createAuditService } from '../src/services/auditService';
import type { AuditEntry, AuditService } from '../src/services/auditService';
import type { CaseService } from '../src/services/caseService';
import { createTimeoutService } from '../src/services/timeoutService';
import { config, coordinatorToken, docs } from './helpers';

/** Ticket 11 audit log against the real DynamoDB table safehaven-audit-log. */
const portfolio = {
  originalText: 'audit test private words',
  language: 'en' as const,
  clothing: [{ item: 'sweater', colour: 'red' }],
  jacketColour: null,
  backpack: { present: false, colour: null },
  heightCue: null,
  approximateAge: '6 years',
  hair: null,
  otherDetails: [],
};
const PARENT_EMAIL = 'audit-parent-private@example.com';
const caseIds: string[] = [];

let server: http.Server;
let baseUrl: string;
let token: string;
let username: string;
let cases: CaseService;
let audit: AuditService;

const api = async (method: string, path: string, opts: { body?: unknown; auth?: boolean } = {}) => {
  const res = await fetch(baseUrl + path, {
    method,
    headers: { ...(opts.auth === false ? {} : { authorization: `Bearer ${token}` }), ...(opts.body ? { 'content-type': 'application/json' } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
};

async function waitFor<T>(fn: () => Promise<T | undefined | false>, ms = 30_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 400));
  }
}

async function seedAlert(caseId: string): Promise<string> {
  const alertId = crypto.randomUUID().replace(/-/g, '');
  await docs.send(
    new ddb.PutCommand({
      TableName: config.aws.tables.matchAlerts,
      Item: { caseId, alertId, sightingId: 'aud1', matchScore: 80, signals: { descriptionScore: 80, faceSimilarity: null, faceUsed: false }, reasoning: 'audit test', attributes: [], annotatedFrameKey: `cases/${caseId}/annotated/${alertId}.jpg`, frameKey: 'f', videoTimestampSeconds: 0, createdAt: new Date().toISOString(), status: 'pending', expiresAt: Math.floor(Date.now() / 1000) + 3600 },
    }),
  );
  return alertId;
}

async function newCase(): Promise<string> {
  const c = await cases.create({ portfolio, zone: 'main-gate', parentEmail: PARENT_EMAIL, uploadTokenHash: 'c'.repeat(64) });
  caseIds.push(c.caseId);
  return c.caseId;
}

const actions = (entries: AuditEntry[]) => entries.map((e) => e.action);

beforeAll(async () => {
  const app = createApp({ config, parentRateLimitPerMinute: 100 });
  cases = app.locals.cases as CaseService;
  audit = app.locals.audit as AuditService;
  server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  token = await coordinatorToken();
  username = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).username;
});

afterAll(async () => {
  await new Promise((r) => server.close(r));
  for (const caseId of caseIds) {
    for (const [table, sk] of [[config.aws.tables.matchAlerts, 'alertId'], [config.aws.tables.sightings, 'sightingId']] as const) {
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

describe('audit log (real DynamoDB)', () => {
  it('records a Case created by a Parent without any personal data', async () => {
    const res = await api('POST', '/api/cases', { auth: false, body: { portfolio, zone: 'main-gate', parentEmail: PARENT_EMAIL } });
    expect(res.status).toBe(201);
    const caseId = res.json.caseId as string;
    caseIds.push(caseId);
    const entries = await audit.list(caseId);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ caseId, actor: 'parent', action: 'case_created', details: { language: 'en', zone: 'main-gate' } });
    expect(JSON.stringify(entries)).not.toMatch(/private|@example\.com|sweater/);
  });

  it('records coordinator views, alert listings and a dismissal with the Cognito username, then serves them coordinator-only', async () => {
    const caseId = await newCase();
    const alertId = await seedAlert(caseId);
    expect((await api('GET', `/api/cases/${caseId}`)).status).toBe(200);
    expect((await api('GET', `/api/cases/${caseId}/alerts`)).status).toBe(200);
    expect((await api('POST', `/api/alerts/${caseId}/${alertId}/dismiss`)).status).toBe(200);

    const res = await api('GET', `/api/cases/${caseId}/audit`);
    expect(res.status).toBe(200);
    const entries = res.json.entries as AuditEntry[];
    expect(actions(entries)).toEqual(['case_viewed', 'alerts_listed', 'alert_dismissed']);
    for (const e of entries) {
      expect(e.actor).toBe(username);
      expect(Date.parse(e.timestamp)).toBeGreaterThan(Date.now() - 60_000);
    }
    expect(entries[2].details).toEqual({ alertId });
    // Same data through the query form. Reading the log is not itself audited.
    const viaQuery = await api('GET', `/api/audit?caseId=${caseId}`);
    expect(viaQuery.json.entries).toEqual(entries);
    expect(actions((await api('GET', `/api/cases/${caseId}/audit`)).json.entries as AuditEntry[])).toHaveLength(3);

    expect((await api('GET', `/api/cases/${caseId}/audit`, { auth: false })).status).toBe(401);
    expect((await api('GET', `/api/audit?caseId=${caseId}`, { auth: false })).status).toBe(401);
    expect((await api('GET', '/api/audit')).status).toBe(400);
    expect((await api('GET', '/api/cases/not-a-uuid/audit')).status).toBe(400);
  });

  it('records the list view once per minute per Case (the console polls it)', async () => {
    const caseId = await newCase();
    await api('GET', '/api/cases');
    await api('GET', '/api/cases');
    const entries = (await audit.list(caseId)).filter((e) => e.action === 'case_viewed');
    expect(entries).toHaveLength(1);
    expect(entries[0].details).toEqual({ via: 'list' });
  });

  it('records close, deletion with per-step outcome, and the audit rows survive the Case data deletion', async () => {
    const caseId = await newCase();
    expect((await api('POST', `/api/cases/${caseId}/close`, { body: { reason: 'found_elsewhere' } })).status).toBe(200);
    const entries = await waitFor(async () => {
      const list = await audit.list(caseId);
      return actions(list).includes('case_data_deleted') && list;
    });
    expect(actions(entries)).toEqual(['case_closed', 'case_data_deleted']);
    expect(entries[0]).toMatchObject({ actor: username, details: { status: 'closed_found_elsewhere' } });
    expect(entries[1]).toMatchObject({ actor: 'system', details: { ok: true, endedAs: 'closed_found_elsewhere', s3: 'ok', collection: 'ok', sightings: 'ok', matchAlerts: 'ok', tombstone: 'ok' } });

    // The Case item is now a tombstone without the Portfolio; audit rows are still there and still readable.
    const item = (await docs.send(new ddb.GetCommand({ TableName: config.aws.tables.cases, Key: { caseId }, ConsistentRead: true }))).Item!;
    expect(item.portfolio).toBeUndefined();
    const again = (await api('GET', `/api/cases/${caseId}/audit`)).json.entries as AuditEntry[];
    expect(again.map((e) => e.eventId)).toEqual(entries.map((e) => e.eventId));
  });

  it('records a timeout as the system actor', async () => {
    const caseId = await newCase();
    const only: CaseService = { ...cases, listOpen: async () => (await cases.listOpen()).filter((c) => c.caseId === caseId), close: cases.close, get: cases.get } as CaseService;
    const closed = await createTimeoutService(only, { ...config.detection, caseTimeoutMinutes: 0.0001 }, audit).runOnce(Date.now() + 60_000);
    expect(closed).toEqual([caseId]);
    const list = await waitFor(async () => {
      const l = await audit.list(caseId);
      return actions(l).includes('case_data_deleted') && l;
    });
    expect(list[0]).toMatchObject({ actor: 'system', action: 'case_timed_out', details: { status: 'timed_out' } });
  });

  it('rows expire by TTL at now + audit.retentionHours (default 24)', async () => {
    const caseId = await newCase();
    await audit.record({ caseId, actor: 'system', action: 'ttl_probe' });
    const short = createAuditService(docs, config.aws, { audit: { retentionHours: 1 } });
    await short.record({ caseId, actor: 'system', action: 'ttl_probe_short' });
    const rows = await audit.list(caseId);
    const now = Math.floor(Date.now() / 1000);
    const long = rows.find((r) => r.action === 'ttl_probe')!;
    const brief = rows.find((r) => r.action === 'ttl_probe_short')!;
    expect(long.expiresAt - now).toBeGreaterThan(24 * 3600 - 120);
    expect(long.expiresAt - now).toBeLessThanOrEqual(24 * 3600);
    expect(brief.expiresAt - now).toBeGreaterThan(3600 - 120);
    expect(brief.expiresAt - now).toBeLessThanOrEqual(3600);
  });
});

describe('failed audit writes (best effort, logged, counted)', () => {
  it('a failing write does not throw, is logged and increments the counter shown on /api/health', async () => {
    // The real DynamoDB answers ResourceNotFoundException for a table that does not exist.
    const broken = createAuditService(docs, { ...config.aws, tables: { ...config.aws.tables, auditLog: 'safehaven-audit-log-does-not-exist' } }, config.detection);
    const lines: string[] = [];
    const spy = vi.spyOn(process.stderr, 'write').mockImplementation(((s: string) => (lines.push(String(s)), true)) as typeof process.stderr.write);
    const app = createApp({ config, audit: broken });
    const s = await new Promise<http.Server>((resolve) => {
      const l = app.listen(0, () => resolve(l));
    });
    try {
      const url = `http://127.0.0.1:${(s.address() as { port: number }).port}`;
      const health0 = (await (await fetch(`${url}/api/health`)).json()) as { auditWriteFailures: number };
      expect(health0.auditWriteFailures).toBe(0);

      const caseId = await newCase();
      const view = await fetch(`${url}/api/cases/${caseId}`, { headers: { authorization: `Bearer ${token}` } });
      expect(view.status).toBe(200); // the user action goes on

      const health1 = (await (await fetch(`${url}/api/health`)).json()) as { auditWriteFailures: number };
      expect(health1.auditWriteFailures).toBe(1);
      spy.mockRestore();
      const logged = lines.join('');
      expect(logged).toContain('audit write failed');
      expect(logged).toMatch(/ResourceNotFoundException/);
      expect(logged).not.toMatch(/private|@example\.com/);
    } finally {
      spy.mockRestore();
      await new Promise((r) => s.close(r));
    }
  });

  it('/api/health on the normal app reports zero failures', async () => {
    const res = await api('GET', '/api/health', { auth: false });
    expect(res.json).toMatchObject({ status: 'ok', auditWriteFailures: 0 });
  });
});