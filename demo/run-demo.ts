/**
 * SafeHaven Aerial demo acceptance suite (ticket 13). See demo/README.md for the run order and env vars.
 *
 *   cd backend
 *   npx tsx --tsconfig ../demo/tsconfig.json ../demo/run-demo.ts                 # against DEMO_API_URL (default http://localhost:3001)
 *   npx tsx --tsconfig ../demo/tsconfig.json ../demo/run-demo.ts --preflight     # inputs, API, sign-in, footage only; creates nothing
 *   npx tsx --tsconfig ../demo/tsconfig.json ../demo/run-demo.ts --cleanup-selftest  # creates one throwaway Case (reviewed Portfolio, no Bedrock), then proves cleanup removes it
 *
 * Needs: the API and the Python worker running against the SAME footage, the coordinator password in
 * .secrets/, AWS credentials (AWS_PROFILE) for read-only evidence checks, and the real AWS services behind them.
 * Nothing here is mocked. A check that cannot run because of account access is reported as BLOCKED(access)
 * with the exact error; a wrong behaviour is FAIL.
 */
import fs = require('fs');
import path = require('path');
import ddb = require('@aws-sdk/lib-dynamodb');
import s3sdk = require('@aws-sdk/client-s3');
import snssdk = require('@aws-sdk/client-sns');
import reksdk = require('@aws-sdk/client-rekognition');
import { checkTombstone, hasDevanagari, looksLikeMp3, personalDataInAudit, statusForError } from './lib/classify';
import { Report } from './lib/report';

type Helpers = typeof import('../backend/test/helpers');

// ---------- settings ----------
const REPO = path.resolve(__dirname, '..');
const apiUrl = (process.env.DEMO_API_URL ?? 'http://localhost:3001').replace(/\/+$/, '');
const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(apiUrl);
const alertTimeoutS = Number(process.env.DEMO_ALERT_TIMEOUT_SECONDS ?? 180);
const droneTimeoutS = Number(process.env.DEMO_DRONE_RETURN_TIMEOUT_SECONDS ?? 180);
const workerStartS = Number(process.env.DEMO_WORKER_START_SECONDS ?? 60);
const zone = process.env.DEMO_ZONE ?? 'main-gate';
const parentEmail = process.env.DEMO_PARENT_EMAIL?.trim() || undefined;
const keepData = process.env.DEMO_KEEP_DATA === '1';
const preflightOnly = process.argv.includes('--preflight');
const cleanupSelftest = process.argv.includes('--cleanup-selftest');
const case1Description = process.env.DEMO_CASE1_DESCRIPTION?.trim() ?? '';
const case2Description = process.env.DEMO_CASE2_DESCRIPTION?.trim() ?? '';
const case3Description = process.env.DEMO_CASE3_DESCRIPTION?.trim() || case1Description;
const case1Photo = process.env.DEMO_CASE1_PHOTO?.trim() || undefined;
const languageHint = process.env.DEMO_LANGUAGE === 'hi' || process.env.DEMO_LANGUAGE === 'en' ? process.env.DEMO_LANGUAGE : undefined;

const report = new Report();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const errText = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e));

interface Created {
  label: string;
  caseId: string;
  hasPhoto: boolean;
  description: string;
  ended: boolean;
}
const created: Created[] = [];

// ---------- http ----------
let helpers: Helpers;
let tokenCache: { token: string; at: number } | undefined;
async function token(): Promise<string> {
  if (!tokenCache || Date.now() - tokenCache.at > 25 * 60_000) tokenCache = { token: await helpers.coordinatorToken(), at: Date.now() };
  return tokenCache.token;
}

interface ApiResult {
  status: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
  text: string;
}
async function api(method: string, route: string, opts: { auth?: boolean; body?: unknown; headers?: Record<string, string> } = {}): Promise<ApiResult> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.auth) headers.authorization = `Bearer ${await token()}`;
  const res = await fetch(`${apiUrl}${route}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    signal: AbortSignal.timeout(90_000),
  });
  const text = await res.text();
  let body: unknown = undefined;
  try {
    body = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: res.status, body, text };
}
const apiErr = (r: ApiResult) => (r.body?.error ? `${r.status} ${r.body.error.code}: ${r.body.error.message}` : `${r.status} ${r.text.slice(0, 300)}`);

// ---------- AWS evidence clients (read-mostly, same account) ----------
let s3: s3sdk.S3Client;
let sns: snssdk.SNSClient;
let rek: reksdk.RekognitionClient;

async function countFrames(caseId: string): Promise<number> {
  const r = await s3.send(new s3sdk.ListObjectsV2Command({ Bucket: helpers.config.aws.bucket, Prefix: `cases/${caseId}/frames/`, MaxKeys: 5 }));
  return r.KeyCount ?? 0;
}
async function countPrefix(prefix: string): Promise<number> {
  const r = await s3.send(new s3sdk.ListObjectsV2Command({ Bucket: helpers.config.aws.bucket, Prefix: prefix, MaxKeys: 50 }));
  return r.KeyCount ?? 0;
}
async function queryAll(table: string, caseId: string): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  let key: Record<string, unknown> | undefined;
  do {
    const r = await helpers.docs.send(
      new ddb.QueryCommand({ TableName: table, KeyConditionExpression: 'caseId = :c', ExpressionAttributeValues: { ':c': caseId }, ConsistentRead: true, ExclusiveStartKey: key }),
    );
    out.push(...((r.Items ?? []) as Record<string, unknown>[]));
    key = r.LastEvaluatedKey;
  } while (key);
  return out;
}
async function sightingStats(caseId: string): Promise<{ sightings: number; scoredFrames: number; bestScore: number }> {
  const rows = await queryAll(helpers.config.aws.tables.sightings, caseId);
  let scored = 0;
  let best = 0;
  for (const r of rows) {
    for (const f of (r.frames as { matchScore?: number }[] | undefined) ?? []) {
      scored++;
      best = Math.max(best, Number(f.matchScore ?? 0));
    }
  }
  return { sightings: rows.length, scoredFrames: scored, bestScore: best };
}

// ---------- steps ----------
async function preflight(): Promise<boolean> {
  const g = 'Preflight';
  console.log(`\n[${g}]`);
  let ok = true;
  const missing: string[] = [];
  if (!case1Description) missing.push('DEMO_CASE1_DESCRIPTION (a description that matches a person in the footage)');
  if (!case2Description) missing.push('DEMO_CASE2_DESCRIPTION (a description of someone who is NOT in the footage)');
  if (missing.length) {
    report.add(g, 'Demo inputs', 'BLOCKED(input)', `Set: ${missing.join('; ')}. See demo/README.md.`);
    ok = false;
  } else if (case1Photo && !fs.existsSync(case1Photo)) {
    report.add(g, 'Demo inputs', 'BLOCKED(input)', `DEMO_CASE1_PHOTO file not found: ${case1Photo}`);
    ok = false;
  } else {
    report.add(g, 'Demo inputs', 'PASS', `zone=${zone}, photo=${case1Photo ? path.basename(case1Photo) : 'none (Case 1 is description-only)'}, window=${alertTimeoutS}s`);
  }

  if (isLocal) {
    try {
      const dir = process.env.SAFEHAVEN_CONFIG_DIR ?? path.join(REPO, 'config');
      const det = JSON.parse(fs.readFileSync(path.join(dir, 'detection.json'), 'utf8')) as { video?: { path?: string } };
      const vp = det.video?.path?.trim() ?? '';
      if (!vp) {
        report.add(g, 'Footage configured', 'BLOCKED(input)', 'video.path in config/detection.json is empty. Pick a clip (demo/README.md footage checklist), run scripts\\check-footage.ps1 on it, then set video.path.');
        ok = false;
      } else {
        const abs = path.isAbsolute(vp) ? vp : path.join(REPO, vp);
        if (fs.existsSync(abs)) report.add(g, 'Footage configured', 'PASS', `video.path = ${vp}`);
        else {
          report.add(g, 'Footage configured', 'BLOCKED(input)', `video.path points at a missing file: ${abs}`);
          ok = false;
        }
      }
    } catch (e) {
      report.add(g, 'Footage configured', 'FAIL', errText(e));
      ok = false;
    }
  } else {
    report.add(g, 'Footage configured', 'SKIP', 'Deployed API: the worker runs in the container. The "worker is analysing frames" check below covers it.');
  }

  try {
    const r = await api('GET', '/api/health');
    if (r.status === 200 && r.body?.status === 'ok') report.add(g, `API reachable (${apiUrl})`, 'PASS', `auditWriteFailures=${r.body.auditWriteFailures ?? 0}`);
    else {
      report.add(g, `API reachable (${apiUrl})`, 'FAIL', `GET /api/health gave ${apiErr(r)}`);
      ok = false;
    }
  } catch (e) {
    report.add(
      g,
      `API reachable (${apiUrl})`,
      'BLOCKED(input)',
      `${errText(e)}. The API is not running. Start the backend: cd backend; $env:AWS_PROFILE='safehaven'; npm run build; npm start   (the simulator and timeout service start with server.js). Or set DEMO_API_URL to the deployed URL.`,
    );
    return false;
  }

  try {
    await token();
    const r = await api('GET', '/api/drones', { auth: true });
    if (r.status === 200) report.add(g, 'Central Coordinator sign-in (Cognito)', 'PASS', `${(r.body.drones ?? []).length} Drone(s) reported`);
    else {
      report.add(g, 'Central Coordinator sign-in (Cognito)', statusForError(apiErr(r)), apiErr(r));
      ok = false;
    }
  } catch (e) {
    report.add(g, 'Central Coordinator sign-in (Cognito)', statusForError(errText(e)), errText(e));
    ok = false;
  }

  try {
    const sub = await sns.send(new snssdk.ListSubscriptionsByTopicCommand({ TopicArn: helpers.config.aws.snsTopicArn }));
    const subs = sub.Subscriptions ?? [];
    const confirmed = subs.filter((s) => s.SubscriptionArn?.startsWith('arn:')).length;
    if (confirmed > 0) report.add(g, 'SNS topic has a confirmed email subscription', 'PASS', `${confirmed} confirmed of ${subs.length}`);
    else report.add(g, 'SNS topic has a confirmed email subscription', 'BLOCKED(input)', `${subs.length} subscription(s), none confirmed. Publish will succeed but nobody receives the security email. Subscribe the team email and click the confirmation link.`);
  } catch (e) {
    report.add(g, 'SNS topic has a confirmed email subscription', 'SKIP', `could not list subscriptions: ${errText(e)}`);
  }
  return ok;
}

/** Creates a Case through the Parent API (and uploads the photo if given). Returns undefined when it could not. */
async function createCase(group: string, label: string, description: string, photo?: string): Promise<Created | undefined> {
  const r = await api('POST', '/api/cases', { body: { description, zone, languageHint, parentEmail } });
  if (r.status !== 201) {
    report.add(group, `${label}: Parent creates the Case`, statusForError(apiErr(r)), apiErr(r));
    return undefined;
  }
  const c: Created = { label, caseId: r.body.caseId, hasPhoto: false, description, ended: false };
  created.push(c);
  const p = r.body.portfolio ?? {};
  report.add(group, `${label}: Parent creates the Case`, 'PASS', `status=${r.body.status}, Portfolio extracted by Bedrock (jacketColour=${p.jacketColour ?? 'null'}, backpack.present=${p.backpack?.present ?? 'null'})`);
  if (photo) {
    const ext = path.extname(photo).toLowerCase();
    const contentType = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    const bytes = fs.readFileSync(photo);
    const headers = { 'x-upload-token': r.body.uploadToken as string };
    const up = await api('POST', `/api/cases/${c.caseId}/photos/upload-urls`, { headers, body: { photos: [{ contentType, size: bytes.length }] } });
    if (up.status !== 200) {
      report.add(group, `${label}: reference photo uploaded`, statusForError(apiErr(up)), apiErr(up));
      return c;
    }
    const target = up.body.uploads[0] as { key: string; url: string };
    const put = await fetch(target.url, { method: 'PUT', headers: { 'content-type': contentType }, body: bytes });
    if (!put.ok) {
      report.add(group, `${label}: reference photo uploaded`, statusForError(await put.text()), `PUT to S3 gave ${put.status}`);
      return c;
    }
    const done = await api('POST', `/api/cases/${c.caseId}/photos/complete`, { headers, body: { keys: [target.key] } });
    if (done.status === 200) {
      c.hasPhoto = true;
      report.add(group, `${label}: reference photo uploaded`, 'PASS', `${bytes.length} bytes, validated by the API`);
    } else report.add(group, `${label}: reference photo uploaded`, statusForError(apiErr(done)), apiErr(done));
  }
  return c;
}

async function waitForWorker(group: string, c: Created): Promise<boolean> {
  const t0 = Date.now();
  while (Date.now() - t0 < workerStartS * 1000) {
    if ((await countFrames(c.caseId)) > 0) {
      report.add(group, `${c.label}: worker is analysing frames`, 'PASS', `first frame stored after ${Math.round((Date.now() - t0) / 1000)}s`);
      return true;
    }
    await sleep(3000);
  }
  report.add(
    group,
    `${c.label}: worker is analysing frames`,
    'FAIL',
    `No frame appeared under cases/${c.caseId}/frames/ within ${workerStartS}s. The Python worker is not running, cannot open video.path, or is stuck. Start it: worker\\.venv\\Scripts\\python.exe -m safehaven_worker (from the worker folder, AWS_PROFILE set) and read its log. A "no alert" result is meaningless while this fails.`,
  );
  return false;
}

interface Alert {
  caseId: string;
  alertId: string;
  matchScore: number;
  signals: { descriptionScore: number; faceSimilarity: number | null; faceUsed: boolean };
  reasoning?: string;
  attributes?: unknown[];
  annotatedFrameUrl?: string;
  location?: { lat: number; lng: number; errorRadiusMeters: number } | null;
  locationReason?: string;
  videoTimestampSeconds?: number;
  status: string;
}

async function pendingAlerts(caseId: string): Promise<Alert[]> {
  const r = await api('GET', '/api/alerts?includeDecided=true', { auth: true });
  if (r.status !== 200) throw new Error(`GET /api/alerts: ${apiErr(r)}`);
  return (r.body.alerts as Alert[]).filter((a) => a.caseId === caseId).sort((a, b) => b.matchScore - a.matchScore);
}

async function waitForAlert(caseId: string, seconds: number): Promise<Alert[]> {
  const t0 = Date.now();
  for (;;) {
    const alerts = await pendingAlerts(caseId);
    if (alerts.length > 0) return alerts;
    if (Date.now() - t0 >= seconds * 1000) return [];
    await sleep(5000);
  }
}

function describeAlert(a: Alert, secs: number): string {
  const sig = a.signals;
  return `Match Score ${a.matchScore} (description ${sig.descriptionScore}, face ${sig.faceSimilarity ?? 'n/a'}, faceUsed=${sig.faceUsed}) after ${secs}s, video t=${a.videoTimestampSeconds ?? '?'}s`;
}

async function assertAlertContent(group: string, label: string, a: Alert, expectPhoto: boolean): Promise<void> {
  const threshold = helpers.config.detection.matchThreshold;
  if (a.matchScore >= threshold) report.add(group, `${label}: Match Score at or above matchThreshold`, 'PASS', `${a.matchScore} >= ${threshold}`);
  else report.add(group, `${label}: Match Score at or above matchThreshold`, 'FAIL', `${a.matchScore} < ${threshold}`);

  const reasons = a.reasoning && a.reasoning.trim().length > 0 && (a.attributes?.length ?? 0) > 0;
  report.add(group, `${label}: reasoning and per-attribute detail present`, reasons ? 'PASS' : 'FAIL', reasons ? `${a.attributes?.length} attributes` : 'reasoning or attributes empty');

  if (expectPhoto) {
    if (a.signals.faceUsed && a.signals.faceSimilarity !== null) report.add(group, `${label}: face signal used`, 'PASS', `face similarity ${a.signals.faceSimilarity}`);
    else report.add(group, `${label}: face signal used`, 'WARN', `A photo was given but the face signal was dropped (faceUsed=false, similarity=${a.signals.faceSimilarity}). The match relied on the description. Usually the face is under faceQuality.minFacePixels or turned away: run check-footage and re-pick the clip or crop/zoom.`);
  } else if (!a.signals.faceUsed && a.signals.faceSimilarity === null) report.add(group, `${label}: face signal absent as expected`, 'PASS', 'no reference photo, description alone decided (ADR 0003)');
  else report.add(group, `${label}: face signal absent as expected`, 'FAIL', `no photo was given but faceUsed=${a.signals.faceUsed}, faceSimilarity=${a.signals.faceSimilarity}`);

  if (a.location && typeof a.location.errorRadiusMeters === 'number') report.add(group, `${label}: estimated location with error radius`, 'PASS', `${a.location.lat.toFixed(5)}, ${a.location.lng.toFixed(5)} +/- ${a.location.errorRadiusMeters} m`);
  else report.add(group, `${label}: estimated location with error radius`, 'FAIL', `location is null (${a.locationReason ?? 'no reason given'})`);

  if (!a.annotatedFrameUrl) report.add(group, `${label}: annotated frame link`, 'FAIL', 'no annotatedFrameUrl');
  else {
    try {
      const res = await fetch(a.annotatedFrameUrl, { signal: AbortSignal.timeout(30_000) });
      const type = res.headers.get('content-type') ?? '';
      const len = Number(res.headers.get('content-length') ?? 0);
      if (res.ok && type.startsWith('image/') && len > 1000) report.add(group, `${label}: annotated frame link`, 'PASS', `${type}, ${len} bytes (short-lived presigned link)`);
      else report.add(group, `${label}: annotated frame link`, 'FAIL', `GET gave ${res.status} ${type} ${len} bytes`);
    } catch (e) {
      report.add(group, `${label}: annotated frame link`, 'FAIL', errText(e));
    }
  }
}

async function endCase(c: Created, why: string): Promise<void> {
  if (c.ended) return;
  const r = await api('POST', `/api/cases/${c.caseId}/close`, { auth: true, body: { reason: 'found_elsewhere' } });
  c.ended = r.status === 200 || r.status === 409;
  if (!c.ended) throw new Error(`close (${why}): ${apiErr(r)}`);
}

// ---------- the three Cases ----------
async function case1(): Promise<{ c: Created; alert: Alert } | undefined> {
  const g = 'Case 1: matching Case (Parent description' + (case1Photo ? ' + photo)' : ')');
  console.log(`\n[${g}]`);
  const c = await createCase(g, 'Case 1', case1Description, case1Photo);
  if (!c) return undefined;
  const drone = await watchDispatch(g, c);
  void drone;
  if (!(await waitForWorker(g, c))) return undefined;
  const t0 = Date.now();
  const alerts = await waitForAlert(c.caseId, alertTimeoutS);
  const secs = Math.round((Date.now() - t0) / 1000);
  if (alerts.length === 0) {
    const st = await sightingStats(c.caseId);
    report.add(g, 'Case 1: Match Alert within the window', 'FAIL', `No Match Alert after ${alertTimeoutS}s. Worker scored ${st.scoredFrames} frame(s) over ${st.sightings} Sighting(s), best Match Score ${st.bestScore} (matchThreshold ${helpers.config.detection.matchThreshold}). If scoredFrames is 0 the worker could not score (Bedrock errors are in its log). Otherwise the description does not fit anyone well enough: check the Portfolio and the footage.`);
    return undefined;
  }
  report.add(g, 'Case 1: Match Alert within the window', 'PASS', describeAlert(alerts[0], secs));
  await assertAlertContent(g, 'Case 1', alerts[0], c.hasPhoto);
  return { c, alert: alerts[0] };
}

async function watchDispatch(group: string, c: Created): Promise<string | undefined> {
  const t0 = Date.now();
  while (Date.now() - t0 < 30_000) {
    const r = await api('GET', '/api/drones', { auth: true });
    const d = (r.body?.drones ?? []).find((x: { assignedCaseId?: string }) => x.assignedCaseId === c.caseId);
    if (d) {
      report.add(group, 'Case 1: Drone dispatched toward the last-seen point', 'PASS', `${d.droneId} state=${d.state}`);
      return d.droneId as string;
    }
    await sleep(2000);
  }
  report.add(group, 'Case 1: Drone dispatched toward the last-seen point', 'FAIL', 'No Drone has this Case as assignedCaseId after 30s. Is the fleet simulator running (npm start runs server.js, which starts it)?');
  return undefined;
}

async function case2(): Promise<void> {
  const g = 'Case 2: non-matching Case';
  console.log(`\n[${g}]`);
  const c = await createCase(g, 'Case 2', case2Description);
  if (!c) return;
  if (!(await waitForWorker(g, c))) return;
  const t0 = Date.now();
  const alerts = await waitForAlert(c.caseId, alertTimeoutS);
  const secs = Math.round((Date.now() - t0) / 1000);
  const st = await sightingStats(c.caseId);
  if (alerts.length > 0) {
    report.add(g, 'Case 2: no Match Alert in the same window', 'FAIL', `False alert after ${secs}s: ${describeAlert(alerts[0], secs)}. Rewrite the Case 2 description so it matches nobody, or raise matchThreshold.`);
    return;
  }
  if (st.scoredFrames === 0) {
    report.add(g, 'Case 2: no Match Alert in the same window', 'FAIL', `No Match Alert, but the worker scored 0 frames, so the result proves nothing (vacuous). Check the worker log for scoring errors.`);
    return;
  }
  report.add(g, 'Case 2: no Match Alert in the same window', 'PASS', `0 alerts in ${alertTimeoutS}s while ${st.scoredFrames} frame(s) of ${st.sightings} Sighting(s) were scored, best Match Score ${st.bestScore}`);
  await endCase(c, 'case 2 done');
}

async function case3(): Promise<void> {
  const g = 'Case 3: description-only variant of Case 1';
  console.log(`\n[${g}]`);
  if (!case1Photo) {
    report.add(g, 'Case 3: Match Alert without a photo', 'SKIP', 'Case 1 was already description-only (no DEMO_CASE1_PHOTO). Set DEMO_CASE1_PHOTO to also test the with-photo variant.');
    return;
  }
  const c = await createCase(g, 'Case 3', case3Description);
  if (!c) return;
  if (!(await waitForWorker(g, c))) return;
  const t0 = Date.now();
  const alerts = await waitForAlert(c.caseId, alertTimeoutS);
  const secs = Math.round((Date.now() - t0) / 1000);
  if (alerts.length === 0) {
    const st = await sightingStats(c.caseId);
    report.add(g, 'Case 3: Match Alert without a photo', 'FAIL', `No Match Alert after ${alertTimeoutS}s with the description alone (scored ${st.scoredFrames} frame(s), best ${st.bestScore}). The description signal alone is below matchThreshold on this footage.`);
    return;
  }
  report.add(g, 'Case 3: Match Alert without a photo', 'PASS', describeAlert(alerts[0], secs));
  await assertAlertContent(g, 'Case 3', alerts[0], false);
  await endCase(c, 'case 3 done');
}

// ---------- confirmation ----------
interface Delivery {
  status: string;
  messageId?: string;
  reason?: string;
  error?: string;
}

async function confirmCase1(c: Created, alert: Alert): Promise<void> {
  const g = 'Confirmation of the Case 1 alert';
  console.log(`\n[${g}]`);
  const before = (await api('GET', '/api/drones', { auth: true })).body?.drones ?? [];
  const assigned = before.find((d: { assignedCaseId?: string }) => d.assignedCaseId === c.caseId);

  const r = await api('POST', `/api/alerts/${c.caseId}/${alert.alertId}/confirm`, { auth: true });
  c.ended = r.status === 200;
  if (r.status !== 200) {
    report.add(g, 'Central Coordinator confirms the alert', statusForError(apiErr(r)), apiErr(r));
    return;
  }
  report.add(g, 'Central Coordinator confirms the alert', 'PASS', `status=${r.body.status}, decidedBy=${r.body.decidedBy}`);
  if (r.body.outcomeError) {
    report.add(g, 'Confirmation handler ran', statusForError(String(r.body.outcomeError)), String(r.body.outcomeError));
    return;
  }
  const o = r.body.outcome;

  // SNS
  const sec = o.emails.security as Delivery;
  if (sec.status === 'sent' && sec.messageId) report.add(g, 'Security email: SNS Publish MessageId', 'PASS', `MessageId ${sec.messageId} (publish accepted; delivery needs a confirmed subscription)`);
  else report.add(g, 'Security email: SNS Publish MessageId', sec.error ? statusForError(sec.error) : 'FAIL', sec.error ?? `status=${sec.status} ${sec.reason ?? ''}`);

  // SES
  const par = o.emails.parent as Delivery;
  if (!parentEmail) report.add(g, 'Parent email: SES SendEmail', 'SKIP', `Not asserted: set DEMO_PARENT_EMAIL (verified in SES while in the sandbox). Case reported status=${par.status}${par.reason ? ' (' + par.reason + ')' : ''}.`);
  else if (par.status === 'sent') report.add(g, 'Parent email: SES SendEmail', 'PASS', `MessageId ${par.messageId}`);
  else if (par.status === 'skipped') report.add(g, 'Parent email: SES SendEmail', 'BLOCKED(input)', `${par.reason}. Set notifications.sesSenderEmail in config/detection.json to a verified SES identity.`);
  else report.add(g, 'Parent email: SES SendEmail', par.error ? statusForError(par.error) : 'FAIL', par.error ?? `status=${par.status}`);

  // Announcement
  const an = o.announcement as { status: string; text?: string; audioBase64?: string; mimeType?: string; voiceId?: string; stage?: string; error?: string };
  if (an.status === 'ok' && an.audioBase64 && looksLikeMp3(an.audioBase64) && hasDevanagari(an.text ?? '')) {
    report.add(g, 'Hindi announcement audio (Bedrock text + Polly)', 'PASS', `voice ${an.voiceId}, ${an.mimeType}, ${Buffer.from(an.audioBase64, 'base64').length} bytes, Devanagari text`);
  } else if (an.status === 'ok') report.add(g, 'Hindi announcement audio (Bedrock text + Polly)', 'FAIL', 'status ok but audio is not MPEG audio or the text has no Devanagari');
  else report.add(g, `Hindi announcement audio (Bedrock text + Polly)`, an.error ? statusForError(an.error) : 'FAIL', `stage=${an.stage}: ${an.error}`);

  const frame = o.confirmedFrame as { status: string; error?: string };
  report.add(g, 'Confirmed annotated frame kept for the email link', frame.status === 'kept' ? 'PASS' : frame.error ? statusForError(frame.error) : 'FAIL', frame.status === 'kept' ? 'copied to confirmed/<caseId>/annotated.jpg' : String(frame.error));

  // Drone returns to patrol
  if (!assigned) report.add(g, 'Drone returns to patrol', 'WARN', 'The Drone was no longer assigned to Case 1 before Confirmation, so the return could not be observed.');
  else {
    const t0 = Date.now();
    let sawReturning = false;
    let final: { state: string; assignedCaseId?: string | null } | undefined;
    while (Date.now() - t0 < droneTimeoutS * 1000) {
      const d = ((await api('GET', '/api/drones', { auth: true })).body?.drones ?? []).find((x: { droneId: string }) => x.droneId === assigned.droneId);
      final = d;
      if (d?.state === 'returning') sawReturning = true;
      if (d?.state === 'patrolling' && !d.assignedCaseId) break;
      await sleep(2000);
    }
    if (final?.state === 'patrolling' && !final.assignedCaseId) report.add(g, 'Drone returns to patrol', 'PASS', `${assigned.droneId}: dispatched -> ${sawReturning ? 'returning -> ' : ''}patrolling in ${Math.round((Date.now() - t0) / 1000)}s`);
    else report.add(g, 'Drone returns to patrol', 'FAIL', `${assigned.droneId} is ${final?.state} (assignedCaseId=${final?.assignedCaseId}) after ${droneTimeoutS}s`);
  }

  // Deletion
  const del = o.deletion as { ok: boolean; s3: { status: string; error?: string }; collection: { status: string }; sightings: { status: string }; matchAlerts: { status: string }; tombstone: { status: string } };
  const steps = ['s3', 'collection', 'sightings', 'matchAlerts', 'tombstone'] as const;
  report.add(g, 'Deletion reported ok by the API', del.ok ? 'PASS' : 'FAIL', steps.map((s) => `${s}=${del[s].status}`).join(', '));
  await sleep(2000);
  const leftObjects = await countPrefix(`cases/${c.caseId}/`);
  const leftSightings = (await queryAll(helpers.config.aws.tables.sightings, c.caseId)).length;
  const leftAlerts = (await queryAll(helpers.config.aws.tables.matchAlerts, c.caseId)).length;
  report.add(g, 'Deletion verified independently (S3, Sightings, Match Alerts)', leftObjects + leftSightings + leftAlerts === 0 ? 'PASS' : 'FAIL', `S3 objects left ${leftObjects}, Sighting rows left ${leftSightings}, Match Alert rows left ${leftAlerts}`);
  if (c.hasPhoto) {
    try {
      await rek.send(new reksdk.DescribeCollectionCommand({ CollectionId: `${helpers.config.aws.rekognitionCollectionPrefix}${c.caseId}` }));
      report.add(g, 'Rekognition face collection deleted', 'FAIL', 'DescribeCollection still finds the collection');
    } catch (e) {
      const name = (e as { name?: string }).name;
      report.add(g, 'Rekognition face collection deleted', name === 'ResourceNotFoundException' ? 'PASS' : statusForError(errText(e)), name === 'ResourceNotFoundException' ? 'ResourceNotFoundException' : errText(e));
    }
  } else report.add(g, 'Rekognition face collection deleted', 'SKIP', 'Case 1 had no photo, so no collection was created');
  const tomb = checkTombstone(await helpers.getStoredCase(c.caseId), 'confirmed');
  report.add(g, 'Tombstone holds no personal data', tomb.ok ? 'PASS' : 'FAIL', tomb.ok ? 'only caseId, status, confirmedAt, expiresAt remain' : tomb.problems.join('; '));
  const open = await api('GET', '/api/cases', { auth: true });
  report.add(g, 'Case no longer listed as open', open.status === 200 && !(open.body.cases ?? []).some((x: { caseId: string }) => x.caseId === c.caseId) ? 'PASS' : 'FAIL', `GET /api/cases ${open.status}`);

  // Late writes by a frame that was in flight when the Case closed (documented in backend/README.md).
  await sleep(8000);
  const late = (await countPrefix(`cases/${c.caseId}/`)) + (await queryAll(helpers.config.aws.tables.sightings, c.caseId)).length;
  if (late > 0) report.add(g, 'No late worker writes after deletion', 'WARN', `${late} object/row(s) reappeared; a frame was in flight at deletion. They expire by TTL and the 24-hour S3 lifecycle rule (ADR 0002).`);
  else report.add(g, 'No late worker writes after deletion', 'PASS', 'nothing reappeared after 8s');

  // Audit
  const aud = await api('GET', `/api/cases/${c.caseId}/audit`, { auth: true });
  if (aud.status !== 200) report.add(g, 'Audit entries', 'FAIL', apiErr(aud));
  else {
    const actions = new Set((aud.body.entries as { action: string }[]).map((e) => e.action));
    const need = ['case_created', 'alert_confirmed', 'notification_sent', 'case_data_deleted'];
    const lack = need.filter((a) => !actions.has(a));
    report.add(g, 'Audit entries for the Case lifecycle', lack.length === 0 ? 'PASS' : 'FAIL', lack.length === 0 ? `${aud.body.entries.length} entries: ${[...actions].join(', ')}` : `missing: ${lack.join(', ')} (have ${[...actions].join(', ')})`);
    const leaks = personalDataInAudit(aud.body.entries, [c.description, parentEmail ?? '']);
    report.add(g, 'Audit log holds no personal data', leaks.length === 0 ? 'PASS' : 'FAIL', leaks.length === 0 ? 'no description or email found' : `found: ${leaks.join(', ')}`);
  }
}

// ---------- cleanup ----------
async function cleanup(): Promise<void> {
  const g = 'Cleanup';
  console.log(`\n[${g}]`);
  const problems: string[] = [];
  for (const c of created) {
    try {
      if (!c.ended) await endCase(c, 'cleanup');
    } catch (e) {
      problems.push(`${c.label}: ${errText(e)}`);
    }
  }
  if (created.length) await sleep(4000); // let the close handlers delete the Case data
  if (!keepData) {
    for (const c of created) {
      try {
        const left = await queryAll(helpers.config.aws.tables.sightings, c.caseId);
        if (left.length) problems.push(`${c.label}: ${left.length} Sighting rows still present (they expire by TTL)`);
        await helpers.deleteCase(c.caseId); // tombstone
        for (const row of await queryAll(helpers.config.aws.tables.auditLog, c.caseId)) {
          await helpers.docs.send(new ddb.DeleteCommand({ TableName: helpers.config.aws.tables.auditLog, Key: { caseId: c.caseId, 'timestamp#eventId': row['timestamp#eventId'] } }));
        }
        const confirmed = await s3.send(new s3sdk.ListObjectsV2Command({ Bucket: helpers.config.aws.bucket, Prefix: `confirmed/${c.caseId}/` }));
        for (const obj of confirmed.Contents ?? []) await s3.send(new s3sdk.DeleteObjectCommand({ Bucket: helpers.config.aws.bucket, Key: obj.Key }));
        const stray = await s3.send(new s3sdk.ListObjectsV2Command({ Bucket: helpers.config.aws.bucket, Prefix: `cases/${c.caseId}/` }));
        for (const obj of stray.Contents ?? []) await s3.send(new s3sdk.DeleteObjectCommand({ Bucket: helpers.config.aws.bucket, Key: obj.Key }));
        try {
          await rek.send(new reksdk.DeleteCollectionCommand({ CollectionId: `${helpers.config.aws.rekognitionCollectionPrefix}${c.caseId}` }));
        } catch (e) {
          if ((e as { name?: string }).name !== 'ResourceNotFoundException') problems.push(`${c.label}: collection ${errText(e)}`);
        }
      } catch (e) {
        problems.push(`${c.label}: ${errText(e)}`);
      }
    }
  }
  const what = keepData ? 'Cases closed; tombstones and audit rows kept (DEMO_KEEP_DATA=1)' : `${created.length} Case(s) closed, and their tombstones, audit rows, confirmed frame and collections removed`;
  report.add(g, 'Demo data removed', problems.length ? 'WARN' : 'PASS', problems.length ? `${what}; leftovers: ${problems.join(' | ')}` : what);
}

/** Proves the cleanup path against the real services without needing Bedrock: a Case from a reviewed Portfolio. */
async function selftestCleanup(): Promise<void> {
  const g = 'Cleanup self-test';
  console.log(`\n[${g}]`);
  const portfolio = {
    originalText: 'demo cleanup self-test',
    language: 'en',
    clothing: [{ item: 't-shirt', colour: 'red' }],
    jacketColour: null,
    backpack: { present: false, colour: null },
    heightCue: null,
    approximateAge: null,
    hair: null,
    otherDetails: [],
  };
  const r = await api('POST', '/api/cases', { body: { portfolio, zone, parentEmail: 'cleanup-selftest@example.com' } });
  if (r.status !== 201) {
    report.add(g, 'Throwaway Case created', statusForError(apiErr(r)), apiErr(r));
    return;
  }
  const c: Created = { label: 'Self-test', caseId: r.body.caseId, hasPhoto: false, description: portfolio.originalText, ended: false };
  created.push(c);
  report.add(g, 'Throwaway Case created', 'PASS', `status=${r.body.status}`);
  await api('GET', `/api/cases/${c.caseId}`, { auth: true });
  await cleanup();
  const left = await helpers.getStoredCase(c.caseId);
  const audit = await queryAll(helpers.config.aws.tables.auditLog, c.caseId);
  report.add(g, 'Case, tombstone and audit rows gone after cleanup', !left && audit.length === 0 ? 'PASS' : 'FAIL', `case item ${left ? 'still present' : 'removed'}, audit rows left ${audit.length}`);
}
// ---------- main ----------
async function main(): Promise<number> {
  console.log(`SafeHaven Aerial demo acceptance suite. API ${apiUrl}${preflightOnly ? ' (preflight only)' : ''}`);
  try {
    helpers = await import('../backend/test/helpers');
  } catch (e) {
    report.add('Preflight', 'Load backend config and AWS clients', 'FAIL', `${errText(e)}. Run from backend/ with npm install done, config/aws.json present and AWS_PROFILE set.`);
    report.print();
    return 1;
  }
  const region = helpers.config.aws.region;
  s3 = new s3sdk.S3Client({ region });
  sns = new snssdk.SNSClient({ region });
  rek = new reksdk.RekognitionClient({ region });

  if (cleanupSelftest) {
    await selftestCleanup();
    report.print();
    return report.exitCode();
  }
  const ready = await preflight();
  if (!ready || preflightOnly) {
    report.print();
    if (!ready) console.log('\nStopped after preflight: fix the items above first.');
    return report.exitCode();
  }
  try {
    const first = await case1();
    if (first?.c) {
      // Cases 2 and 3 run while Case 1 stays open (several open Cases, ticket 11). Its alert is not re-scored.
      await case2();
      await case3();
      await confirmCase1(first.c, first.alert);
    } else if (!report.has('BLOCKED(access)')) {
      console.log('\nCase 1 produced no Match Alert; running Case 2 only to show the no-alert behaviour is not vacuous.');
      await case2();
    } else {
      report.add('Case 2: non-matching Case', 'Case 2 and Case 3 and Confirmation', 'SKIP', 'Not run: Case 1 was blocked by account access.');
    }
  } catch (e) {
    report.add('Run', 'Unexpected error', statusForError(errText(e)), errText(e));
  } finally {
    try {
      await cleanup();
    } catch (e) {
      report.add('Cleanup', 'Demo data removed', 'WARN', errText(e));
    }
  }
  report.print();
  return report.exitCode();
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(errText(e));
    process.exit(1);
  },
);
