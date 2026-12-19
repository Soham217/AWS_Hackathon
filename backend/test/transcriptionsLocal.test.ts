import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import polly = require('@aws-sdk/client-polly');
import { config, startApp } from './helpers';
import type { RunningApp } from './helpers';
import { keysUnder, pollyClient, prefixOf } from './voiceFixtures';
import { LocalWhisperTranscriptionProvider } from '../src/services/transcriptionLocal';
import type { LocalWhisperSettings } from '../src/services/transcriptionLocal';
import { createAwsClients } from '../src/services/awsClients';
import { AppError } from '../src/utils/errors';
import { startLocalTranscriber } from './localTranscriber';
import type { LocalTranscriber } from './localTranscriber';

/**
 * Local multilingual voice intake: the real transcriber service (Whisper), real Polly speech, real S3, the real API.
 * Skips with a clear reason when transcriber/.venv or the Whisper model is missing.
 */
const HINDI = 'लाल जैकेट और नीला बैग वाला छह साल का लड़का';
const ENGLISH = 'a six year old boy in a red jacket with a blue backpack';

let service: LocalTranscriber | undefined;
let skipReason: string | null = null;
const clients = createAwsClients(config.aws.region);

beforeAll(async () => {
  const started = await startLocalTranscriber();
  if ('skip' in started) {
    skipReason = started.skip;
    console.warn(`SKIPPED: ${skipReason}`);
  } else {
    service = started;
  }
}, 300_000);
afterAll(async () => service?.stop());

const settings = (over: Partial<LocalWhisperSettings> = {}): LocalWhisperSettings => ({
  url: service?.url ?? 'http://127.0.0.1:1',
  timeoutSeconds: 120,
  resultTtlSeconds: 300,
  ...over,
});
const provider = (over: Partial<LocalWhisperSettings> = {}) =>
  new LocalWhisperTranscriptionProvider(clients.s3, config.aws, config.detection, settings(over));

async function speak(text: string, voice: 'Kajal' | 'Joanna', languageCode: 'hi-IN' | 'en-IN' | 'en-US'): Promise<Buffer> {
  const res = await pollyClient.send(new polly.SynthesizeSpeechCommand({ Text: text, VoiceId: voice, Engine: 'neural', LanguageCode: languageCode, OutputFormat: 'ogg_vorbis' }));
  return Buffer.from(await res.AudioStream!.transformToByteArray());
}

async function put(url: string, body: Uint8Array, type = 'audio/ogg') {
  const res = await fetch(url, { method: 'PUT', headers: { 'content-type': type }, body: body as unknown as BodyInit });
  expect(res.status).toBe(200);
}

async function poll(p: { get(id: string): Promise<{ status: string }> }, jobId: string) {
  let r = await p.get(jobId);
  for (let i = 0; i < 120 && r.status === 'IN_PROGRESS'; i++) {
    await new Promise((res) => setTimeout(res, 1000));
    r = await p.get(jobId);
  }
  return r;
}

describe('LocalWhisperTranscriptionProvider (real service, real S3)', () => {
  it('hindi speech: IN_PROGRESS then COMPLETED with language hi, audio removed from S3, result handed over once', async (ctx) => {
    if (skipReason) ctx.skip(skipReason);
    const p = provider();
    const audio = await speak(HINDI, 'Kajal', 'hi-IN');
    const t = await p.createUpload('audio/ogg', audio.length);
    await put(t.uploadUrl, audio);
    await p.start(t.jobId);
    expect((await p.get(t.jobId)).status).toBe('IN_PROGRESS');
    const done = (await poll(p, t.jobId)) as { status: string; text: string; language: string; confidence?: number };
    expect(done.status).toBe('COMPLETED');
    expect(done.language).toBe('hi');
    expect(done.text).toContain('लाल');
    expect(done.text).toMatch(/नीला|नीली|बैग|बेग/);
    expect(done.confidence).toBeGreaterThan(0.5);
    expect(await keysUnder(prefixOf(t.jobId))).toEqual([]);
    await expect(p.get(t.jobId)).rejects.toMatchObject({ status: 404, code: 'transcription_not_found' });
    expect(p.jobCount()).toBe(0);
  }, 240_000);

  it('start is idempotent and start before upload is a clear 400', async (ctx) => {
    if (skipReason) ctx.skip(skipReason);
    const p = provider();
    const t = await p.createUpload('audio/ogg', 100);
    await expect(p.start(t.jobId)).rejects.toMatchObject({ status: 400, code: 'audio_missing' });
    const audio = await speak(ENGLISH, 'Joanna', 'en-US');
    const t2 = await p.createUpload('audio/ogg', audio.length);
    await put(t2.uploadUrl, audio);
    await p.start(t2.jobId);
    await p.start(t2.jobId);
    expect(p.jobCount()).toBe(1);
    expect((await poll(p, t2.jobId)).status).toBe('COMPLETED');
  }, 240_000);

  it('bytes that are not audio are rejected with 422 and deleted', async (ctx) => {
    if (skipReason) ctx.skip(skipReason);
    const p = provider();
    const t = await p.createUpload('audio/ogg', 12);
    await put(t.uploadUrl, new TextEncoder().encode('not an audio'));
    await expect(p.start(t.jobId)).rejects.toMatchObject({ status: 422, code: 'invalid_audio' });
    expect(await keysUnder(prefixOf(t.jobId))).toEqual([]);
  }, 60_000);

  it('a file with an Ogg header that the service cannot decode becomes FAILED and is deleted', async (ctx) => {
    if (skipReason) ctx.skip(skipReason);
    const p = provider();
    const junk = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(300, 7)]);
    const t = await p.createUpload('audio/ogg', junk.length);
    await put(t.uploadUrl, junk);
    await p.start(t.jobId);
    expect(await poll(p, t.jobId)).toEqual({ status: 'FAILED' });
    expect(await keysUnder(prefixOf(t.jobId))).toEqual([]);
  }, 120_000);

  it('a result nobody reads expires after the TTL and its audio is gone', async (ctx) => {
    if (skipReason) ctx.skip(skipReason);
    const p = provider({ resultTtlSeconds: 2 });
    const junk = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(300, 7)]);
    const t = await p.createUpload('audio/ogg', junk.length);
    await put(t.uploadUrl, junk);
    await p.start(t.jobId);
    await new Promise((r) => setTimeout(r, 6000)); // the service answers in well under 6 s, then the TTL passes
    await expect(p.get(t.jobId)).rejects.toMatchObject({ status: 404 });
    expect(p.jobCount()).toBe(0);
    expect(await keysUnder(prefixOf(t.jobId))).toEqual([]);
  }, 60_000);

  it('service unreachable: 503 transcription_unavailable with reason local_service_unreachable, audio deleted', async () => {
    const p = provider({ url: 'http://127.0.0.1:1' });
    const junk = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(300, 7)]);
    const t = await p.createUpload('audio/ogg', junk.length);
    await put(t.uploadUrl, junk);
    const err = await p.start(t.jobId).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ status: 503, code: 'transcription_unavailable', reason: 'local_service_unreachable' });
    expect(await keysUnder(prefixOf(t.jobId))).toEqual([]);
  }, 60_000);

  it('service too slow: the poll answers 503 with reason local_service_timeout', async (ctx) => {
    if (skipReason) ctx.skip(skipReason);
    const p = provider({ timeoutSeconds: 0.05 });
    const audio = await speak(ENGLISH, 'Joanna', 'en-US');
    const t = await p.createUpload('audio/ogg', audio.length);
    await put(t.uploadUrl, audio);
    await p.start(t.jobId); // the health check is fast, the transcription is not
    let err: unknown;
    for (let i = 0; i < 30 && !err; i++) {
      await new Promise((r) => setTimeout(r, 500));
      err = await p.get(t.jobId).then(() => undefined, (e: unknown) => e);
    }
    expect(err).toMatchObject({ status: 503, code: 'transcription_unavailable', reason: 'local_service_timeout' });
    expect(await keysUnder(prefixOf(t.jobId))).toEqual([]);
  }, 60_000);
});

describe('voice intake through the real API with provider local-whisper', () => {
  let app: RunningApp;
  let down: RunningApp;
  const withLocal = (url: string) => ({
    ...config,
    detection: { ...config.detection, transcription: { enabled: true, provider: 'local-whisper' as const, local: { url, timeoutSeconds: 120, resultTtlSeconds: 300 } } },
  });

  beforeAll(async () => {
    app = await startApp({ config: withLocal(service?.url ?? 'http://127.0.0.1:1'), transcriptionRateLimitPerMinute: 100 });
    down = await startApp({ config: withLocal('http://127.0.0.1:1'), transcriptionRateLimitPerMinute: 100 });
  }, 120_000);
  afterAll(async () => {
    await Promise.all([app?.close(), down?.close()]);
  });

  async function call(base: RunningApp, method: string, path: string, body?: unknown) {
    const res = await fetch(base.baseUrl + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : undefined };
  }

  /** The browser's three calls from a real audio buffer. */
  async function viaApi(audio: Buffer) {
    const created = await call(app, 'POST', '/api/transcriptions', { contentType: 'audio/ogg', size: audio.length });
    expect(created.status).toBe(201);
    await put(created.json.uploadUrl, audio);
    const started = await call(app, 'POST', `/api/transcriptions/${created.json.jobId}/start`);
    expect(started.status).toBe(202);
    expect(started.json).toEqual({ status: 'IN_PROGRESS' });
    let r = await call(app, 'GET', `/api/transcriptions/${created.json.jobId}`);
    for (let i = 0; i < 120 && r.json.status === 'IN_PROGRESS'; i++) {
      await new Promise((res) => setTimeout(res, 1000));
      r = await call(app, 'GET', `/api/transcriptions/${created.json.jobId}`);
    }
    expect(await keysUnder(prefixOf(created.json.jobId))).toEqual([]);
    return r.json as { status: string; text: string; language: string; confidence: number };
  }

  it('reports the active transcription provider on /api/health', async () => {
    const h = await call(app, 'GET', '/api/health');
    expect(h.status).toBe(200);
    expect(h.json.transcriptionProvider).toBe('local-whisper');
  });

  it('English (Polly Joanna): COMPLETED, language en, key words present', async (ctx) => {
    if (skipReason) ctx.skip(skipReason);
    const t = await viaApi(await speak(ENGLISH, 'Joanna', 'en-US'));
    expect(t.status).toBe('COMPLETED');
    expect(t.language).toBe('en');
    const text = t.text.toLowerCase();
    for (const w of ['red', 'jacket', 'blue', 'backpack']) expect(text).toContain(w);
    expect(text).toMatch(/six|6/);
  }, 240_000);

  it('English with an Indian accent (Polly Kajal en-IN): language en', async (ctx) => {
    if (skipReason) ctx.skip(skipReason);
    const t = await viaApi(await speak(ENGLISH, 'Kajal', 'en-IN'));
    expect(t.status).toBe('COMPLETED');
    expect(t.language).toBe('en');
    expect(t.text.toLowerCase()).toContain('backpack');
  }, 240_000);

  it('Hindi (Polly Kajal): COMPLETED, language hi, Devanagari key words present', async (ctx) => {
    if (skipReason) ctx.skip(skipReason);
    const t = await viaApi(await speak(HINDI, 'Kajal', 'hi-IN'));
    expect(t.status).toBe('COMPLETED');
    expect(t.language).toBe('hi');
    expect(t.text).toContain('लाल');
    expect(t.text).toMatch(/नीला|नीली/);
    expect(t.text).toMatch(/बैग|बेग/);
  }, 240_000);

  it('service down: the existing 503 transcription_unavailable with reason local_service_unreachable, no crash', async () => {
    const audio = await speak(ENGLISH, 'Joanna', 'en-US');
    const created = await call(down, 'POST', '/api/transcriptions', { contentType: 'audio/ogg', size: audio.length });
    expect(created.status).toBe(201);
    await put(created.json.uploadUrl, audio);
    const started = await call(down, 'POST', `/api/transcriptions/${created.json.jobId}/start`);
    expect(started.status).toBe(503);
    expect(started.json.error).toMatchObject({ code: 'transcription_unavailable', reason: 'local_service_unreachable' });
    expect(await keysUnder(prefixOf(created.json.jobId))).toEqual([]);
    expect((await call(down, 'GET', '/api/health')).status).toBe(200);
  }, 60_000);
});
