import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import s3 = require('@aws-sdk/client-s3');
import { config, deleteCase, getStoredCase, startApp } from './helpers';
import type { RunningApp } from './helpers';

/**
 * Parent intake (ticket 04) against the real S3 bucket and DynamoDB table.
 * Model-dependent tests (extract) run through the configured provider (config/detection.json llm.provider).
 */
let app: RunningApp;
const createdIds: string[] = [];
const s3Client = new s3.S3Client({ region: config.aws.region });

/** A real 1x1 PNG. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

const portfolio = {
  originalText: 'test intake: red t-shirt, green backpack',
  language: 'en',
  clothing: [{ item: 't-shirt', colour: 'red' }],
  jacketColour: null,
  backpack: { present: true, colour: 'green' },
  heightCue: null,
  approximateAge: '6 years',
  hair: null,
  otherDetails: [],
};

async function call(method: string, path: string, opts: { body?: unknown; uploadToken?: string } = {}) {
  const res = await fetch(app.baseUrl + path, {
    method,
    headers: { 'content-type': 'application/json', ...(opts.uploadToken ? { 'x-upload-token': opts.uploadToken } : {}) },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : undefined };
}

/** Creates a Case from a reviewed Portfolio (no Bedrock needed). */
async function newCase(extra: Record<string, unknown> = {}) {
  const r = await call('POST', '/api/cases', { body: { portfolio, ...extra } });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  createdIds.push(r.json.caseId);
  return r.json as { caseId: string; uploadToken: string; portfolio: typeof portfolio };
}

async function listKeys(caseId: string): Promise<string[]> {
  const res = await s3Client.send(new s3.ListObjectsV2Command({ Bucket: config.aws.bucket, Prefix: `cases/${caseId}/` }));
  return (res.Contents ?? []).map((o) => o.Key!);
}

beforeAll(async () => {
  app = await startApp();
});

afterAll(async () => {
  for (const id of createdIds) {
    const keys = await listKeys(id);
    if (keys.length) await s3Client.send(new s3.DeleteObjectsCommand({ Bucket: config.aws.bucket, Delete: { Objects: keys.map((Key) => ({ Key })) } }));
    await deleteCase(id);
  }
  await app.close();
});

describe('GET /api/zones', () => {
  it('is anonymous and lists Patrol Zones with id, label and center only', async () => {
    const r = await call('GET', '/api/zones');
    expect(r.status).toBe(200);
    expect(r.json.zones.length).toBeGreaterThan(0);
    for (const z of r.json.zones) {
      expect(Object.keys(z).sort()).toEqual(['center', 'id', 'label']);
      expect(typeof z.center.lat).toBe('number');
    }
  });
});

describe('POST /api/cases with a reviewed Portfolio', () => {
  it('stores zone, lastSeen and parentEmail, returns an upload token, and hides the token hash from the coordinator view', async () => {
    const zone = (await call('GET', '/api/zones')).json.zones[0];
    const created = await newCase({ zone: zone.id, lastSeen: zone.center, parentEmail: 'parent@example.com' });
    expect(created.uploadToken.length).toBeGreaterThanOrEqual(40);
    expect(created.portfolio).toEqual(portfolio);
    expect((created as Record<string, unknown>).parentEmail).toBeUndefined();

    const stored = await getStoredCase(created.caseId);
    expect(stored?.zone).toBe(zone.id);
    expect(stored?.lastSeen).toEqual(zone.center);
    expect(stored?.parentEmail).toBe('parent@example.com');
    expect(stored?.portfolio).toEqual(portfolio);
    expect(stored?.uploadTokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(stored)).not.toContain(created.uploadToken);
  });

  it('rejects an invalid email, an off-schema Portfolio and a body with neither description nor Portfolio', async () => {
    expect((await call('POST', '/api/cases', { body: { portfolio, parentEmail: 'nope' } })).status).toBe(400);
    expect((await call('POST', '/api/cases', { body: { portfolio: { ...portfolio, extra: 1 } } })).status).toBe(400);
    expect((await call('POST', '/api/cases', { body: { portfolio: { ...portfolio, hair: 5 } } })).status).toBe(400);
    expect((await call('POST', '/api/cases', { body: { zone: 'main-gate' } })).status).toBe(400);
  });
});

describe('reference photos', () => {
  it('requires the Case upload token', async () => {
    const c = await newCase();
    const body = { photos: [{ contentType: 'image/png', size: PNG.length }] };
    const url = `/api/cases/${c.caseId}/photos/upload-urls`;
    expect((await call('POST', url, { body })).status).toBe(403);
    expect((await call('POST', url, { body, uploadToken: 'wrong' })).status).toBe(403);
    expect((await call('POST', url, { body, uploadToken: (await newCase()).uploadToken })).status).toBe(403); // another Case's token
    expect((await call('POST', `/api/cases/00000000-0000-4000-8000-000000000000/photos/upload-urls`, { body, uploadToken: c.uploadToken })).status).toBe(403);
    expect((await call('POST', url, { body, uploadToken: c.uploadToken })).status).toBe(200);
    expect((await call('POST', `/api/cases/${c.caseId}/photos/complete`, { body: { keys: [`cases/${c.caseId}/reference/0`] } })).status).toBe(403);
  });

  it('rejects bad content types, oversized and too many photos', async () => {
    const c = await newCase();
    const url = `/api/cases/${c.caseId}/photos/upload-urls`;
    const post = (photos: unknown) => call('POST', url, { body: { photos }, uploadToken: c.uploadToken });
    expect((await post([{ contentType: 'image/gif', size: 10 }])).status).toBe(400);
    expect((await post([{ contentType: 'text/html', size: 10 }])).status).toBe(400);
    expect((await post([{ contentType: 'image/png', size: 5 * 1024 * 1024 + 1 }])).status).toBe(400);
    expect((await post([{ contentType: 'image/png', size: 0 }])).status).toBe(400);
    expect((await post([])).status).toBe(400);
    expect((await post(Array.from({ length: 6 }, () => ({ contentType: 'image/png', size: 10 })))).status).toBe(400);
  });

  it('uploads through presigned URLs to the private bucket, verifies, records keys on the Case, and the bytes read back', async () => {
    const c = await newCase();
    const up = await call('POST', `/api/cases/${c.caseId}/photos/upload-urls`, {
      body: { photos: [{ contentType: 'image/png', size: PNG.length }, { contentType: 'image/png', size: PNG.length }] },
      uploadToken: c.uploadToken,
    });
    expect(up.status).toBe(200);
    expect(up.json.uploads.map((u: { key: string }) => u.key)).toEqual([`cases/${c.caseId}/reference/0`, `cases/${c.caseId}/reference/1`]);
    for (const u of up.json.uploads) {
      const put = await fetch(u.url, { method: 'PUT', headers: { 'content-type': u.contentType }, body: PNG });
      expect(put.status, await put.text()).toBe(200);
    }

    const done = await call('POST', `/api/cases/${c.caseId}/photos/complete`, { body: { keys: up.json.uploads.map((u: { key: string }) => u.key) }, uploadToken: c.uploadToken });
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    expect((await getStoredCase(c.caseId))?.photoKeys).toEqual(done.json.photoKeys);

    const obj = await s3Client.send(new s3.GetObjectCommand({ Bucket: config.aws.bucket, Key: done.json.photoKeys[0] }));
    expect(Buffer.from(await obj.Body!.transformToByteArray()).equals(PNG)).toBe(true);
    expect(obj.ContentType).toBe('image/png');
  });

  it('rejects a presigned PUT whose size or content type differs from what was requested', async () => {
    const c = await newCase();
    const up = await call('POST', `/api/cases/${c.caseId}/photos/upload-urls`, {
      body: { photos: [{ contentType: 'image/png', size: PNG.length }] },
      uploadToken: c.uploadToken,
    });
    const u = up.json.uploads[0];
    expect((await fetch(u.url, { method: 'PUT', headers: { 'content-type': 'image/jpeg' }, body: PNG })).status).toBe(403);
    expect((await fetch(u.url, { method: 'PUT', headers: { 'content-type': 'image/png' }, body: Buffer.concat([PNG, PNG]) })).status).toBe(403);
  });

  it('deletes and rejects a file whose bytes are not the declared image type', async () => {
    const c = await newCase();
    const notImage = Buffer.from('<html>this is not a png</html>');
    const up = await call('POST', `/api/cases/${c.caseId}/photos/upload-urls`, {
      body: { photos: [{ contentType: 'image/png', size: notImage.length }] },
      uploadToken: c.uploadToken,
    });
    const u = up.json.uploads[0];
    expect((await fetch(u.url, { method: 'PUT', headers: { 'content-type': 'image/png' }, body: notImage })).status).toBe(200);
    const done = await call('POST', `/api/cases/${c.caseId}/photos/complete`, { body: { keys: [u.key] }, uploadToken: c.uploadToken });
    expect(done.status).toBe(422);
    expect(await listKeys(c.caseId)).toEqual([]);
    expect((await getStoredCase(c.caseId))?.photoKeys).toBeUndefined();
  });

  it('rejects completing keys that do not belong to the Case or were never uploaded', async () => {
    const c = await newCase();
    const other = await newCase();
    const complete = (keys: string[]) => call('POST', `/api/cases/${c.caseId}/photos/complete`, { body: { keys }, uploadToken: c.uploadToken });
    expect((await complete([`cases/${other.caseId}/reference/0`])).status).toBe(400);
    expect((await complete([`cases/${c.caseId}/reference/../../x`])).status).toBe(400);
    expect((await complete([`cases/${c.caseId}/reference/0`])).status).toBe(400); // not uploaded
  });
});

describe('POST /api/cases/extract', () => {
  it('rejects an empty or off-schema body without calling the model', async () => {
    expect((await call('POST', '/api/cases/extract', { body: {} })).status).toBe(400);
    expect((await call('POST', '/api/cases/extract', { body: { description: 'x', zone: 'a' } })).status).toBe(400);
  });

  it('returns a structured Portfolio and stores nothing (real model call)', async () => {
    const description = 'My daughter is 5, wearing a yellow jacket and a pink backpack, long black hair.';
    const r = await call('POST', '/api/cases/extract', { body: { description, languageHint: 'en' } });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.portfolio.originalText).toBe(description);
    expect(r.json.portfolio.jacketColour).toMatch(/yellow/i);
    expect(r.json.portfolio.backpack.colour).toMatch(/pink/i);
    expect(r.json.caseId).toBeUndefined();
  });

  it('extracts the short Hindi description (red jacket, blue bag, six year old boy) through the model provider', async () => {
    const description = '\u0932\u093e\u0932 \u091c\u0948\u0915\u0947\u091f \u0914\u0930 \u0928\u0940\u0932\u093e \u092c\u0948\u0917 \u0935\u093e\u0932\u093e \u091b\u0939 \u0938\u093e\u0932 \u0915\u093e \u0932\u0921\u093c\u0915\u093e';
    const r = await call('POST', '/api/cases/extract', { body: { description, languageHint: 'hi' } });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.portfolio.language).toBe('hi');
    expect(r.json.portfolio.jacketColour).toMatch(/red/i);
    expect(r.json.portfolio.backpack.colour).toMatch(/blue/i);
    expect(r.json.portfolio.approximateAge).toMatch(/6|six/i);
  });
});
