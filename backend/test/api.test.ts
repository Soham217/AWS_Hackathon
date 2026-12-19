import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import ddb = require('@aws-sdk/lib-dynamodb');
import crypto = require('crypto');
import { config, coordinatorToken, deleteCase, docs, getStoredCase, startApp } from './helpers';
import type { RunningApp } from './helpers';

/**
 * API-seam tests: the real Express app on a real port, with the real DynamoDB, Cognito and Bedrock behind it.
 * Later tickets add their tests here or in sibling files, using the same helpers.
 */
let app: RunningApp;
let token: string;
const createdIds: string[] = [];

async function call(method: string, path: string, opts: { token?: string; body?: unknown; raw?: string } = {}) {
  const res = await fetch(app.baseUrl + path, {
    method,
    headers: { 'content-type': 'application/json', ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}) },
    body: opts.raw ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)),
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : undefined };
}

/** Writes a Case straight into the real DynamoDB table so coordinator endpoints can be tested without Bedrock. */
async function seedCase(tag: string) {
  const caseId = crypto.randomUUID();
  createdIds.push(caseId);
  const item = {
    caseId,
    status: 'open',
    createdAt: new Date().toISOString(),
    language: 'en',
    zone: `test-${tag}`,
    portfolio: {
      originalText: `test ${tag}`,
      language: 'en',
      clothing: [],
      jacketColour: null,
      backpack: { present: null, colour: null },
      heightCue: null,
      approximateAge: null,
      hair: null,
      otherDetails: [],
    },
    expiresAt: Math.floor(Date.now() / 1000) + 600,
  };
  await docs.send(new ddb.PutCommand({ TableName: config.aws.tables.cases, Item: item }));
  return item;
}

beforeAll(async () => {
  app = await startApp();
  token = await coordinatorToken();
});

afterAll(async () => {
  await Promise.all(createdIds.map(deleteCase));
  await app.close();
});

describe('health and trust boundary', () => {
  it('GET /api/health is ok', async () => {
    const r = await call('GET', '/api/health');
    expect(r.status).toBe(200);
    expect(r.json.status).toBe('ok');
    // ADR 0004: the provider and model in use are visible to operators and judges.
    expect(r.json.modelProvider).toEqual({ provider: config.detection.llm?.provider, modelId: config.detection.llm?.[config.detection.llm.provider]?.modelId });
  });

  it('rejects coordinator endpoints without a token', async () => {
    expect((await call('GET', '/api/cases')).status).toBe(401);
    expect((await call('GET', `/api/cases/${crypto.randomUUID()}`)).status).toBe(401);
    expect((await call('POST', `/api/cases/${crypto.randomUUID()}/close`)).status).toBe(401);
  });

  it('rejects an invalid token', async () => {
    const r = await call('GET', '/api/cases', { token: 'not.a.jwt' });
    expect(r.status).toBe(401);
  });

  it('rejects an empty or invalid Case body with 400', async () => {
    expect((await call('POST', '/api/cases', { body: {} })).status).toBe(400);
    expect((await call('POST', '/api/cases', { body: { description: 'x', languageHint: 'fr' } })).status).toBe(400);
    expect((await call('POST', '/api/cases', { body: { description: 'x', extra: 1 } })).status).toBe(400);
    expect((await call('POST', '/api/cases', { raw: '{bad json' })).status).toBe(400);
  });

  it('rejects an oversized body with 413', async () => {
    const r = await call('POST', '/api/cases', { body: { description: 'a'.repeat(40_000) } });
    expect(r.status).toBe(413);
  });

  it('rate-limits anonymous Case submissions', async () => {
    const limited = await startApp({ parentRateLimitPerMinute: 2 });
    try {
      const post = () => fetch(limited.baseUrl + '/api/cases', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      expect((await post()).status).toBe(400);
      expect((await post()).status).toBe(400);
      expect((await post()).status).toBe(429);
    } finally {
      await limited.close();
    }
  });
});

describe('coordinator endpoints: list, get, close (Case seeded in real DynamoDB)', () => {
  it('lists open Cases with their Portfolio, gets one, and closes it', async () => {
    const seeded = await seedCase('lifecycle');

    const list = await call('GET', '/api/cases', { token });
    expect(list.status).toBe(200);
    const found = list.json.cases.find((c: { caseId: string }) => c.caseId === seeded.caseId);
    expect(found.portfolio.originalText).toBe('test lifecycle');

    const one = await call('GET', `/api/cases/${seeded.caseId}`, { token });
    expect(one.status).toBe(200);
    expect(one.json.zone).toBe('test-lifecycle');

    const closed = await call('POST', `/api/cases/${seeded.caseId}/close`, { token });
    expect(closed.status).toBe(200);
    expect(closed.json.status).toBe('closed_found_elsewhere');
    expect((await getStoredCase(seeded.caseId))?.status).toBe('closed_found_elsewhere');

    const after = await call('GET', '/api/cases', { token });
    expect(after.json.cases.some((c: { caseId: string }) => c.caseId === seeded.caseId)).toBe(false);

    expect((await call('POST', `/api/cases/${seeded.caseId}/close`, { token })).status).toBe(409);
  });

  it('returns 404 for an unknown Case and 400 for a malformed id', async () => {
    expect((await call('GET', `/api/cases/${crypto.randomUUID()}`, { token })).status).toBe(404);
    expect((await call('POST', `/api/cases/${crypto.randomUUID()}/close`, { token })).status).toBe(404);
    expect((await call('GET', '/api/cases/not-a-uuid', { token })).status).toBe(400);
  });
});

describe('create Case from a typed description (real model call through the configured provider, config/detection.json llm)', () => {
  it('English description produces a stored Portfolio', async () => {
    const description =
      'My son is about 6 years old, short for his age, with black hair. He is wearing a red t-shirt, blue jeans and a navy jacket, and carrying a green backpack.';
    const r = await call('POST', '/api/cases', { body: { description, languageHint: 'en', zone: 'test-english', parentEmail: 'parent@example.com' } });
    if (r.json?.caseId) createdIds.push(r.json.caseId);
    expect(r.status, JSON.stringify(r.json)).toBe(201);

    const p = r.json.portfolio;
    expect(p.originalText).toBe(description);
    expect(p.language).toBe('en');
    expect(p.jacketColour).toMatch(/navy|blue/i);
    expect(p.backpack.present).toBe(true);
    expect(p.backpack.colour).toMatch(/green/i);
    expect(p.hair).toMatch(/black/i);
    expect(p.approximateAge).toMatch(/6|six/i);
    expect(JSON.stringify(p.clothing)).toMatch(/red/i);
    expect(r.json.parentEmail).toBeUndefined();

    const stored = await getStoredCase(r.json.caseId);
    expect(stored?.status).toBe('open');
    expect(stored?.portfolio).toEqual(p);
    const ttl = stored?.expiresAt as number;
    expect(ttl).toBeGreaterThan(Date.now() / 1000);
    expect(ttl).toBeLessThanOrEqual(Date.now() / 1000 + config.detection.caseTimeoutMinutes * 60 + 5);

    const fetched = await call('GET', `/api/cases/${r.json.caseId}`, { token });
    expect(fetched.json.portfolio).toEqual(p);
  });

  it('Hindi description produces the same structured Portfolio', async () => {
    const description =
      'मेरा बेटा लगभग 6 साल का है, उसके बाल काले हैं। उसने लाल टी-शर्ट, नीली जींस और गहरे नीले रंग की जैकेट पहनी है, और उसके पास हरे रंग का बैग है।';
    const r = await call('POST', '/api/cases', { body: { description, languageHint: 'hi', zone: 'test-hindi' } });
    if (r.json?.caseId) createdIds.push(r.json.caseId);
    expect(r.status, JSON.stringify(r.json)).toBe(201);

    const p = r.json.portfolio;
    expect(p.originalText).toBe(description);
    expect(p.language).toBe('hi');
    expect(p.jacketColour).toMatch(/navy|blue/i);
    expect(p.backpack.present).toBe(true);
    expect(p.backpack.colour).toMatch(/green/i);
    expect(p.hair).toMatch(/black/i);
    expect(JSON.stringify(p.clothing)).toMatch(/red/i);

    expect((await getStoredCase(r.json.caseId))?.portfolio).toEqual(p);
  });
});
