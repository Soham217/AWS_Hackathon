import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config, startApp } from './helpers';
import type { RunningApp } from './helpers';
import { ENGLISH_SENTENCE, keysUnder, prefixOf, speak } from './voiceFixtures';

/**
 * Voice intake API (ticket 12) against the real API, the real S3 bucket and the real Amazon Transcribe.
 * Nothing here is mocked. See transcriptions.integration.test.ts for the Hindi/English transcript tests.
 */
let app: RunningApp;
let limited: RunningApp;
let disabled: RunningApp;

const withTranscription = (over: Partial<typeof config.detection.transcription>) => ({
  ...config,
  detection: { ...config.detection, transcription: { ...config.detection.transcription, ...over } },
});

beforeAll(async () => {
  // The default provider is local-whisper. These ticket 12 tests exercise Amazon Transcribe, so they select it explicitly.
  const amazon = withTranscription({ provider: 'amazon-transcribe' });
  app = await startApp({ config: amazon, transcriptionRateLimitPerMinute: 100 });
  limited = await startApp({ config: amazon, transcriptionRateLimitPerMinute: 2 });
  disabled = await startApp({ config: withTranscription({ enabled: false }) });
});
afterAll(async () => {
  await Promise.all([app.close(), limited.close(), disabled.close()]);
});

async function call(base: RunningApp, method: string, path: string, body?: unknown) {
  const res = await fetch(base.baseUrl + path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : undefined };
}

describe('POST /api/transcriptions request validation', () => {
  it.each([
    ['unsupported type', { contentType: 'audio/mpeg', size: 1000 }],
    ['type with codecs suffix', { contentType: 'audio/webm;codecs=opus', size: 1000 }],
    ['zero size', { contentType: 'audio/webm', size: 0 }],
    ['over 5 MB', { contentType: 'audio/webm', size: 5 * 1024 * 1024 + 1 }],
    ['extra field', { contentType: 'audio/webm', size: 10, key: 'cases/x' }],
    ['empty body', {}],
  ])('rejects %s with 400 invalid_request', async (_name, body) => {
    const r = await call(app, 'POST', '/api/transcriptions', body);
    expect(r.status).toBe(400);
    expect(r.json.error.code).toBe('invalid_request');
  });

  it('rejects malformed job ids on start and get', async () => {
    for (const id of ['nope', 'safehaven-xyz', '..%2F..%2Fcases']) {
      expect((await call(app, 'POST', `/api/transcriptions/${id}/start`)).status).toBe(400);
      expect((await call(app, 'GET', `/api/transcriptions/${id}`)).status).toBe(400);
    }
  });
});

describe('voice intake when transcription is switched off', () => {
  it('answers 503 transcription_unavailable on every step and does not crash', async () => {
    const id = `safehaven-${'a'.repeat(32)}`;
    for (const r of [
      await call(disabled, 'POST', '/api/transcriptions', { contentType: 'audio/webm', size: 1000 }),
      await call(disabled, 'POST', `/api/transcriptions/${id}/start`),
      await call(disabled, 'GET', `/api/transcriptions/${id}`),
    ]) {
      expect(r.status).toBe(503);
      expect(r.json.error.code).toBe('transcription_unavailable');
    }
    expect((await call(disabled, 'GET', '/api/health')).status).toBe(200);
  });
});

describe('S3 upload of audio (real bucket)', () => {
  it('issues an unguessable id and a presigned PUT under transcribe/<random>/, then removes it on invalid audio', async () => {
    const created = await call(app, 'POST', '/api/transcriptions', { contentType: 'audio/webm', size: 8 });
    expect(created.status).toBe(201);
    expect(created.json.jobId).toMatch(/^safehaven-[0-9a-f]{32}$/);
    const url = new URL(created.json.uploadUrl);
    expect(url.pathname).toBe(`/${prefixOf(created.json.jobId)}0.webm`);
    expect(url.searchParams.get('X-Amz-Signature')).toBeTruthy();

    // Starting before the upload is a clear client error.
    const early = await call(app, 'POST', `/api/transcriptions/${created.json.jobId}/start`);
    expect(early.status).toBe(400);
    expect(early.json.error.code).toBe('audio_missing');

    // The signed size and type are enforced by S3: a different length is refused.
    const tooBig = await fetch(created.json.uploadUrl, { method: 'PUT', headers: { 'content-type': 'audio/webm' }, body: new Uint8Array(64) });
    expect(tooBig.status).toBe(403);
    const wrongType = await fetch(created.json.uploadUrl, { method: 'PUT', headers: { 'content-type': 'audio/mp4' }, body: new Uint8Array(8) });
    expect(wrongType.status).toBe(403);

    // Bytes that are not audio are accepted by S3 (it cannot look), then rejected and deleted by start.
    const put = await fetch(created.json.uploadUrl, { method: 'PUT', headers: { 'content-type': 'audio/webm' }, body: new TextEncoder().encode('not audi') });
    expect(put.status).toBe(200);
    expect(await keysUnder(prefixOf(created.json.jobId))).toHaveLength(1);
    const started = await call(app, 'POST', `/api/transcriptions/${created.json.jobId}/start`);
    expect(started.status).toBe(422);
    expect(started.json.error.code).toBe('invalid_audio');
    expect(await keysUnder(prefixOf(created.json.jobId))).toEqual([]);
  });
});

describe('rate limit', () => {
  it('has its own stricter limiter on creating transcriptions', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push((await call(limited, 'POST', '/api/transcriptions', { contentType: 'audio/webm', size: 10 })).status);
    expect(statuses).toEqual([201, 201, 429, 429]);
  });
});

describe('start against the real Amazon Transcribe', () => {
  it('returns the clear 503 when the account is not subscribed, or 202 when it is (either real outcome is accepted)', async () => {
    const audio = await speak(ENGLISH_SENTENCE, 'en-IN');
    const created = await call(app, 'POST', '/api/transcriptions', { contentType: 'audio/ogg', size: audio.length });
    expect(created.status).toBe(201);
    const put = await fetch(created.json.uploadUrl, { method: 'PUT', headers: { 'content-type': 'audio/ogg' }, body: new Uint8Array(audio) });
    expect(put.status).toBe(200);

    const started = await call(app, 'POST', `/api/transcriptions/${created.json.jobId}/start`);
    const prefix = prefixOf(created.json.jobId);
    if (started.status === 503) {
      console.info('OUTCOME: Transcribe not enabled on this account (SubscriptionRequiredException), API answered 503 transcription_unavailable');
      expect(started.json.error.code).toBe('transcription_unavailable');
      // Data minimisation: the audio is deleted when the job could not start.
      expect(await keysUnder(prefix)).toEqual([]);
      const polled = await call(app, 'GET', `/api/transcriptions/${created.json.jobId}`);
      expect(polled.status).toBe(503);
      expect(polled.json.error.code).toBe('transcription_unavailable');
    } else {
      console.info('OUTCOME: Transcribe is enabled on this account, API answered 202 IN_PROGRESS');
      expect(started.status).toBe(202);
      expect(started.json.status).toBe('IN_PROGRESS');
      // Finish the job so audio, output and the Transcribe job are cleaned up.
      let last = await call(app, 'GET', `/api/transcriptions/${created.json.jobId}`);
      for (let i = 0; i < 60 && last.json.status === 'IN_PROGRESS'; i++) {
        await new Promise((r) => setTimeout(r, 3000));
        last = await call(app, 'GET', `/api/transcriptions/${created.json.jobId}`);
      }
      expect(['COMPLETED', 'FAILED']).toContain(last.json.status);
      expect(await keysUnder(prefix)).toEqual([]);
    }
  }, 240_000);
});

