# backend

Express API in TypeScript, compiled to CommonJS (`import x = require('x')`, `esModuleInterop` off).

## Layout

```
src/
  app.ts          createApp(): builds the Express app (no listen). Used by server.ts and tests.
  server.ts       Entry point: listens on PORT (default 3001).
  routes/         One router file per feature, registered in routes/index.ts.
  controllers/    Request handling: validate input, call services, shape the response.
  services/       Business logic and AWS calls (caseService, portfolioService, transcriptionProvider).
  utils/          config loader, auth middleware, validation, errors, logger.
test/
  helpers.ts      startApp() on a random port, coordinatorToken(), DynamoDB helpers.
  api.test.ts     API-seam tests against the real AWS services.
  unit/           Pure-function tests.
```

## Environment

| Variable | Default | Meaning |
| --- | --- | --- |
| `AWS_PROFILE` | none | Use `safehaven` locally. On Fargate the task role is used. |
| `PORT` | `3001` | Listen port. |
| `CORS_ORIGINS` | `http://localhost:5173` | Comma-separated allowed browser origins. |
| `PARENT_RATE_LIMIT_PER_MINUTE` | `10` | Anonymous Case submissions per IP per minute. |
| `SAFEHAVEN_CONFIG_DIR` | `../config` | Directory with `aws.json` and `detection.json`. |
| `NVIDIA_API_KEY` | none | API key for `llm.provider: "nvidia"`. Required in the deployed container. For local development only, the gitignored `.secrets/nvidia.env` (line `NVIDIA_API_KEY=...`) is read when the variable is unset. Never logged. |

## Endpoints

All bodies are JSON, max 16 KB (larger gets 413). Errors are `{ "error": { "code", "message" } }`.

| Method and path | Who | Description |
| --- | --- | --- |
| `GET /api/health` | anyone | `{ status: "ok", time, auditWriteFailures, modelProvider: { provider, modelId } }`. `modelProvider` is the model provider in use (ADR 0004), shown as a footer badge in the console. |
| `POST /api/cases` | Parent (anonymous, rate-limited) | Body: `{ description (1-2000 chars), languageHint?: "en"\|"hi", zone?, lastSeen?: {lat,lng}, parentEmail? }`. Extracts the Portfolio with the configured model provider (`llm.provider`), then stores the Case. Instead of `description` the body may carry a reviewed `portfolio` (same schema as stored; `description` or `portfolio` is required). 201: `{ caseId, status, createdAt, portfolio, uploadToken }`. `uploadToken` is shown once; only its SHA-256 is stored (`uploadTokenHash`, never returned to the Central Coordinator). 400 invalid body, 429 rate limit, 502 model provider failure or invalid model output (message carries the real, sanitised error). |
| `GET /api/zones` | anyone | `{ zones: [{ id, label: {en,hi}, center: {lat,lng} }] }` (from `config/zones.json`). |
| `POST /api/cases/extract` | Parent (anonymous, rate-limited) | Body: `{ description (1-2000 chars), languageHint? }`. 200: `{ portfolio }`. Stores nothing. 502 on model provider failure. |
| `POST /api/transcriptions` | Parent (anonymous, `TRANSCRIPTION_RATE_LIMIT_PER_MINUTE`, default 5/IP/min) | Body: `{ contentType: "audio/webm"\|"audio/ogg"\|"audio/mp4", size (1 to 5242880) }`. 201: `{ jobId, uploadUrl }`. `jobId` is `safehaven-` + 128 random bits (hex) and is also the Transcribe job name. `uploadUrl` is a presigned PUT to `transcribe/<random>/0.<ext>` (type and length are signed). 400 invalid body, 429, 503 `transcription_unavailable`. |
| `POST /api/transcriptions/:jobId/start` | same limiter | After the PUT. Checks size and magic bytes (bad file: deleted, 422 `invalid_audio`; not uploaded: 400 `audio_missing`), then starts a Transcribe batch job (`IdentifyLanguage`, `hi-IN`/`en-IN`, output `transcribe/<random>/out.json`, bucket KMS key). 202 `{ status: "IN_PROGRESS" }`. 503 `transcription_unavailable` when Transcribe is switched off (`detection.json` `transcription.enabled`) or the account is not subscribed (`SubscriptionRequiredException`); the audio is deleted. Repeat calls are harmless. |
| `GET /api/transcriptions/:jobId` | Parent (anonymous, 24x the limit above) | 200: `{ status: "IN_PROGRESS" }`, `{ status: "FAILED" }` or `{ status: "COMPLETED", text, language: "hi"\|"en", confidence? }`. After COMPLETED or FAILED is read the audio and output objects and the Transcribe job are deleted, so a later call returns 404 `transcription_not_found`. 400 bad id, 503 as above. Audio and transcript text are never logged. |
| `POST /api/cases/:id/photos/upload-urls` | Parent with upload token | Header `x-upload-token`. Body: `{ photos: [{ contentType: image/jpeg\|png\|webp, size (1..5 MB) }] }` (1-5 photos). 200: `{ uploads: [{ key, url, contentType }] }`; the browser PUTs each file to `url` with the same `content-type`. Keys are `cases/<caseId>/reference/<n>`. 403 for a missing or wrong token. |
| `POST /api/cases/:id/photos/complete` | Parent with upload token | Body: `{ keys }`. Reads the first bytes of each object, checks size, declared type and magic bytes, deletes the uploads and returns 422 if any fails, otherwise stores `photoKeys` on the Case. 200: `{ photoKeys }`. |
| `GET /api/cases` | Central Coordinator | `{ cases: Case[] }`, open Cases, newest first. |
| `GET /api/cases/:id` | Central Coordinator | One Case. 404 if missing, 400 if the id is not a UUID. |
| `POST /api/cases/:id/close` | Central Coordinator | Optional body `{ reason: "found_elsewhere" }` (the only reason). Sets status `closed_found_elsewhere`. 409 if already closed. |
| `POST /api/alerts/:caseId/:alertId/dismiss` | Central Coordinator | Alert -> `dismissed` (`decidedAt`, `decidedBy` = Cognito username), the Sighting id is added to the Case's `dismissedSightings` string set (one DynamoDB transaction), the Case stays open. 404 unknown ids, 409 alert not pending or Case not open. |
| `POST /api/alerts/:caseId/:alertId/confirm` | Central Coordinator | Alert -> `confirmed` (conditional write: one concurrent decision wins), Case -> `confirmed` through `cases.close` (close event releases the Drones), then `ConfirmationHandler.onConfirmed`. Same 404/409 rules. 200 body: `{ caseId, alertId, status, decidedAt, decidedBy, outcome }` (`outcomeError` instead of `outcome` if the handler itself threw), see Confirmation outputs below. |
| `GET /api/cases/:id/alerts` | Central Coordinator | `{ alerts: MatchAlert[] }`, every Match Alert of the Case, ranked by `matchScore` descending. 404 if the Case does not exist, 400 if the id is not a UUID. |
| `GET /api/alerts` (alerts also carry `location: {lat, lng, errorRadiusMeters, droneId, droneAltitudeMeters, estimatedAt} \| null` and, when null, `locationReason`; ticket 08, passed through unchanged) | Central Coordinator | `{ alerts: MatchAlert[] }`, pending Match Alerts of all open Cases, ranked by `matchScore` descending. `?includeDecided=true` appends the confirmed/dismissed ones (ranked, after the pending ones). |
| `GET /api/drones` | Central Coordinator | `{ drones: [{droneId, state: patrolling\|dispatched\|returning, position:{lat,lng}, altitudeMeters, headingDegrees, assignedCaseId, orbiting, homeZone, updatedAt}], dispatches: [{caseId, point, droneIds}] }`. |
| `GET /api/venue` | Central Coordinator | Venue bounds, orbit radius, camera, and Patrol Zones with polygon, centre and waypoints. |
| `POST /api/volunteers/session` | Volunteer (anonymous, `VOLUNTEER_RATE_LIMIT_PER_MINUTE`, default 20/IP/min) | Body `{ name, phone, role: "volunteer"\|"security"\|"medic", accessCode }`. The venue code is `VOLUNTEER_ACCESS_CODE` (default `safehaven-demo` locally). 201: `{ token, volunteer }`. The token is shown once; only its SHA-256 is stored (as the DynamoDB key). 401 `invalid_access_code`, 400 invalid body, 429. |
| `GET /api/volunteers/me`, `PATCH /api/volunteers/me` | Volunteer | The signed-in responder. PATCH body: `{ availability?: "available"\|"busy"\|"off", lastLocation?: {lat,lng} }`. |
| `GET /api/volunteer/venue` | Volunteer | `{ venue, zones: [{id,label,center,bounds}], reunificationPoint }` for the in-app map. No Case data. |
| `GET /api/volunteer/missions` | Volunteer | `{ missions: Mission[] }`, active missions of the whole response team (first to accept wins). `?includeEnded=true` returns only this responder's ended missions. |
| `GET /api/volunteer/missions/:id` | Volunteer | One mission with the full evidence and a presigned `frameUrl`. |
| `POST /api/volunteer/missions/:id/claim` | Volunteer | `dispatched` -> `accepted`, conditionally: 409 `mission_taken` when another responder won. |
| `POST /api/volunteer/missions/:id/status` | Volunteer | Body `{ status: "en_route"\|"arrived"\|"searching"\|"child_found"\|"reuniting"\|"reunited", note?, location? }`. Only the responder who accepted it (403 otherwise), only the next status in the chain (409). `child_found` stores the note/position, `reunited` closes the response. |
| `GET /api/volunteers` | Central Coordinator | `{ volunteers: VolunteerProfile[] }` for the console. |
| `GET /api/volunteer-missions` | Central Coordinator | `{ missions: Mission[] }`, every mission including ended ones. |
| `POST /api/volunteer-missions/demo` | Central Coordinator | Seeds a clearly marked demo mission (no real Match Alert needed while the model providers are blocked). |
| `POST /api/volunteer-missions/:id/cancel` | Central Coordinator | Stops an active mission. |

Central Coordinator endpoints need `Authorization: Bearer <Cognito access token>` from the user pool in `config/aws.json`; otherwise 401.

### Case

`{ caseId, status: open|confirmed|closed_found_elsewhere|timed_out, createdAt, closedAt?, language: en|hi, zone?, lastSeen?, parentEmail?, photoKeys?, portfolio, expiresAt }`. `expiresAt` is epoch seconds (`now + caseTimeoutMinutes`) and is the DynamoDB TTL attribute; data never outlives the 24-hour retention limit (ADR 0002).

### Portfolio

`{ originalText, language: en|hi, clothing: [{item, colour|null}], jacketColour, backpack: {present, colour}, heightCue, approximateAge, hair, otherDetails: [] }`. Values are in English; `null` means the Parent did not say. The model output is validated strictly (`services/portfolioSchema.ts`); anything off-schema is rejected with 502, never filled in.

### MatchAlert

Written by the Python worker (`worker/`), read here. Confirm and dismiss are ticket 09.

`{ caseId, alertId, sightingId, matchScore (0-100), signals: { descriptionScore, faceSimilarity: number|null, faceUsed }, reasoning, attributes: [{ name, expected, observed, match: true|false|"unknown" }], annotatedFrameUrl, annotatedFrameUrlExpiresInSeconds, videoTimestampSeconds, box?: { left, top, width, height } (0-1), capturedAt?, createdAt, status: pending|confirmed|dismissed, decidedAt?, decidedBy? }`. `annotatedFrameUrl` is a presigned S3 GET link that lives `presignedUrlSeconds` (config). S3 keys are not returned.

### Volunteer response

The ground team uses the Expo app in `volunteer-app/`. Everything lives in one DynamoDB table (`aws.tables.volunteers`, `pk`/`sk`): responder profiles at `VOLUNTEER#<sha256(token)>` / `PROFILE`, missions at `MISSION` / `<uuid>`. The bearer token is never stored, only its hash.

A Confirmation dispatches a mission from `confirmationHandler.ts` **before** the Case prefix is deleted: the annotated frame is copied to `volunteer/<missionId>/match.jpg` and the Portfolio, match evidence, zone and estimated location are snapshotted into the mission. Statuses: `dispatched -> accepted -> en_route -> arrived -> searching -> child_found -> reuniting -> reunited` (or `cancelled`). Every change is appended to the mission's `history` and is visible on the console's Volunteer Response board.

Missions carry `expiresAt` (24 hours). TTL is not enabled on this table (the account's IAM policy denied `dynamodb:UpdateTimeToLive`), so the service filters expired items instead.

## Adding things (conventions for later tickets)

- **Route**: add `routes/<feature>Routes.ts` exporting a factory that returns an `express.Router`, a matching `controllers/<feature>Controller.ts`, and register it in `routes/index.ts`. Put `deps.coordinatorOnly` on every Central Coordinator route. Validate every body and param with a zod schema in `utils/validation.ts` via `parseOrThrow`.
- **Service**: add `services/<name>.ts` exporting an interface and a `create...` factory that takes its AWS client and config. Construct it in `app.ts` and pass it through `RouteDeps`. Add new SDK clients to `services/awsClients.ts`.
- **Errors**: throw `AppError(status, code, message)` for client-facing errors. Let AWS errors surface with `describeError(err)`; never return invented data.
- **Logging**: use `logger`; never log photo/audio bytes, tokens, emails or description text.
- **Config**: add keys to the zod schema in `utils/config.ts` and document them in `config/README.md`.
- **Tests**: API tests use `startApp()` and real AWS services, tag data uniquely and delete it in `afterAll`.

## Commands

```powershell
npm install
$env:AWS_PROFILE = 'safehaven'
npm run dev          # tsx watch
npm run build        # tsc -> dist/
npm start            # node dist/server.js
npm run typecheck
npm run lint
npm run test:unit
npm test             # unit + API tests against real AWS
```

## Fleet simulator (ticket 05)

- `services/gpsProvider.ts`: `GpsProvider` (position, altitude, heading, timestamp per Drone). `SimulatedGpsProvider` flies the waypoint loops, goes straight to a point and orbits it. `DeviceGpsProvider` is the unimplemented future real source and throws.
- `services/fleetSimulator.ts`: ticks every `tickSeconds`, runs Dispatch, writes each Drone to the `safehaven-drones` table (key `droneId`; fields `state`, `position`, `altitudeMeters`, `headingDegrees`, `assignedCaseId`, `orbiting`, `homeZone`, `updatedAt`, `updatedAtMs`, `track` = last 10 samples `{t, lat, lng, altitudeMeters, headingDegrees}`).
- `services/caseEvents.ts`: `createCaseEvents()` with `onOpened`/`onClosed`. The case service emits after `create` and after `close`; the simulator subscribes. Any Case status change out of `open` (confirmed, closed_found_elsewhere, timed_out) releases its Drones.
- Dispatch rule: one Case per Drone; the K nearest non-dispatched Drones by great-circle distance (ties on id); Cases without a free Drone wait and are served newest first when a Drone frees up. A Case without `lastSeen` uses its zone centre.
- `fleet.getDroneSnapshot(droneId, timestampMsOrDate)` returns `{ droneId, timestamp, position, altitudeMeters, headingDegrees }` interpolated from the last 5 minutes (in-process only; a separate process reads the `track` in the drones table and uses `interpolateSnapshot`).
- `fleet.start()` (called by `server.ts`) starts the timer and reconciles with stored open Cases; `fleet.stop()` stops it. Tests use manual `fleet.tick(dt)`.

## Decisions, timeout and the ticket 10 hooks (ticket 09)

- `services/decisionService.ts`: `dismiss` / `confirm` (see endpoints). Decisions are DynamoDB conditional writes, so two coordinators cannot both decide one alert. `decidedBy` is the Cognito username (access tokens carry no email).
- `services/confirmationHandler.ts`: `ConfirmationHandler { onConfirmed({ caseId, alertId }): Promise<void> }`. `createApp({ confirmationHandler })` injects it; the default (`createApp` without an override) is the real handler, see Confirmation outputs. It runs after the decision is stored; if it throws the error is logged and the Confirmation stands. Ticket 10 puts the SNS email, announcement and data deletion here.
- `app.locals.caseEvents.onClosed(listener)`: runs after every Case leaves `open` with the Case carrying its new status (`confirmed`, `closed_found_elsewhere`, `timed_out`). Ticket 10 hangs data deletion on timeout and manual close here (`registerCaseCleanup`).
- `services/timeoutService.ts`: `server.ts` starts it; it scans open Cases every `timeouts.checkSeconds` (config/detection.json) and closes those with `createdAt + caseTimeoutMinutes` passed as `timed_out` through the case service. `runOnce()` is exposed for tests (`app.locals.timeouts`). It does not use DynamoDB TTL.

## Confirmation outputs and data deletion (ticket 10)

`createApp()` wires the real `ConfirmationHandler` (`services/confirmationHandler.ts`); `createApp({ confirmationHandler })` still replaces it in tests. `onConfirmed` returns a `ConfirmationOutcome`, which the confirm response carries as `outcome`:

```
{ emails: { security, parent }, announcement, confirmedFrame, deletion }
delivery:      { status: 'sent', messageId } | { status: 'skipped', reason } | { status: 'failed', error }
announcement:  { status: 'ok', text (Hindi), audioBase64, mimeType: 'audio/mpeg', voiceId } | { status: 'failed', stage: 'compose'|'speech', error }
confirmedFrame:{ status: 'kept', linkExpiresInSeconds } | { status: 'failed', error }
deletion:      { ok, s3, collection, sightings, matchAlerts, tombstone }   each { status: 'ok'|'failed'|'skipped', ... }
```

Order: gather (Case, Portfolio, Match Alert, zone) -> copy the confirmed annotated frame and, in parallel, compose and speak the announcement -> security and Parent emails (independent) -> deletion. Every step has its own error handling; one failure never blocks another, and deletion always runs after the notifications were attempted. The audio is returned in the response and never stored.

- **Security email**: SNS `Publish` to `safehaven-alerts` (subject under 100 characters, plain text). It reaches whoever has a confirmed subscription on the topic. Publish succeeds with none. `securityEmail` in `detection.json` is for display and logging only.
- **Parent email**: Amazon SES `SendEmail` (text and HTML) behind the `ParentNotifier` interface (`services/notifiers.ts`), because SNS cannot email an unsubscribed address. The sender is `notifications.sesSenderEmail` (a verified SES identity). While the account is in the SES sandbox the recipient must also be verified, otherwise SES answers `MessageRejected` and the outcome reports that exact error. Empty sender: `{ status: 'skipped', reason: 'skipped: sender not configured' }`. No Parent email on the Case: skipped too.
- **Email content** (`services/confirmationMessage.ts`): Portfolio summary, zone label (English and Hindi), estimated location with a `https://www.google.com/maps?q=lat,lng` link when the alert has one, confirmation time in ISO and IST, frame capture time, Match Score, a presigned link to the frame, and a reminder that a person confirmed the match. No photo, no Parent email, not the Parent's original words.
- **Frame link vs deletion**: only the confirmed alert's annotated frame is copied to `confirmed/<caseId>/annotated.jpg` (same bucket, bucket KMS default encryption). The link lives `min(presignedUrlSeconds, 24 h)`. The bucket lifecycle rule `expire-all-1d` has an empty prefix, so `confirmed/` expires within about a day. This is the one object that outlives Confirmation.
- **Announcement** (`services/announcementService.ts`): The model provider adapter (`generateText`, `llm.*` config) writes 2 to 4 short Hindi sentences from the structured Portfolio fields and the zone's Hindi label (`config/zones.json`). It never sees the photo, the Parent's email or the Parent's own words. The Portfolio and Case have no child-name field, so no name is announced. The reply must contain Devanagari text, otherwise it is rejected. Polly then speaks it (voice `pollyVoice`, engine and language from `aws.json` `polly`, mp3). If the model call fails, the exact error is reported and no text is substituted.
- **Deletion** (`services/deletionService.ts`), for every Case ending: S3 prefix `cases/<caseId>/` (paginated `ListObjectsV2`, `DeleteObjects` in batches; the bucket is not versioned), Rekognition collection `<rekognitionCollectionPrefix><caseId>` (`ResourceNotFound` ignored), the Case's rows in `safehaven-sightings` and `safehaven-match-alerts` (paginated Query, `BatchWriteItem`), then the Case item becomes a tombstone `{ caseId, status, confirmedAt (confirmed) | closedAt (other endings), expiresAt = now + 24 h }` with every personal field removed. Steps are independent and idempotent (a second run deletes nothing and keeps the original time); a partial failure is returned and logged, and can be retried by calling `deleteCase` again. It refuses to run on an `open` Case. The audit log table is not touched.
- **Other endings**: `registerCaseCleanup` listens to `caseEvents.onClosed` and runs the same deletion for `closed_found_elsewhere` and `timed_out`, with no notifications and no kept frame. `confirmed` is skipped there because the handler deletes after the notifications.
- **Worker and deleted Cases**: the worker only analyses Cases returned by its scan for `status == open` (`worker/safehaven_worker/cases.py`), so a tombstone is never analysed (tested: `listOpen()` excludes it). A frame the worker was already processing when the Case closed can still write rows or objects after deletion. Those expire through the sightings/alerts TTL (`expiresAt`) and the 24-hour S3 lifecycle rule.
- **IAM** (app role): `ses:SendEmail`, `sns:Publish`, `polly:SynthesizeSpeech`, `bedrock:Converse`, `rekognition:DeleteCollection` and `ListFaces`, `s3:GetObject/PutObject/DeleteObject` and `s3:ListBucket`, `dynamodb:Query/BatchWriteItem/PutItem/GetItem`, KMS encrypt/decrypt. `safehaven-app-policy` v4 has all of them.
## Audit log, link lifetimes and several open Cases (ticket 11)

**Audit log** (`services/auditService.ts`, table `safehaven-audit-log`: key `caseId` + `timestamp#eventId`, TTL `expiresAt`). `record({ caseId, actor, action, details? })` is best effort: it never throws. A failed write logs `audit write failed` (error code and Case id only) and increments a counter that `GET /api/health` returns as `auditWriteFailures`; the user action carries on. Rows expire by TTL at `now + audit.retentionHours` (default and maximum 24, `config/detection.json`; see `config/README.md`).

| Action | Actor | Written by |
| --- | --- | --- |
| `case_created` | `parent` | `POST /api/cases` |
| `case_viewed` (`via: detail` or `list`) | Cognito username | `GET /api/cases/:id`, `GET /api/cases` (list view: once per minute per Case and user, because the console polls) |
| `alerts_listed` (`count`, or `via: queue`) | Cognito username | `GET /api/cases/:id/alerts`, `GET /api/alerts` (queue: once per minute per Case and user) |
| `alert_dismissed`, `alert_confirmed` (`alertId`) | Cognito username | the decision endpoints |
| `case_closed` (`status`) | Cognito username | `POST /api/cases/:id/close` |
| `case_timed_out` | `system` | timeout service |
| `notification_sent` (`channel`: `security_email`, `parent_email`, `announcement`, `confirmed_frame`; `outcome`: `ok`/`skipped`/`error`; `errorCode`) | `system` | confirmation handler |
| `case_data_deleted` (`ok`, `endedAs`, per step `s3`/`collection`/`sightings`/`matchAlerts`/`tombstone` = `ok`/`failed`/`skipped`, `<step>Error` = error name) | `system` | deletion service |

Entries hold ids, action names, statuses, timestamps and error codes only. `sanitizeDetails` drops keys that could carry personal data (email, text, photo, transcript, description, portfolio, url, token, key, name) and replaces values that are not short `[A-Za-z0-9_.:-]` strings with `[redacted]`. The deletion service never touches the audit table, so the rows outlive the Case data (they expire on their own); this is tested. Reading the log is not audited (no recursion).

- `GET /api/cases/:id/audit` and `GET /api/audit?caseId=<uuid>` (Central Coordinator): `{ caseId, entries: [{ caseId, timestamp, eventId, actor, action, details, expiresAt }] }`, oldest first. The Case item may be a tombstone or gone; the entries are still returned. `GET /api/audit` without `caseId` is 400.
- Frontend: `features/console/AuditPanel.tsx` ("Activity" under each open Case, loaded on click).

**Link lifetimes.** `utils/presign.ts` is the only place a presigned link is minted (a test fails if another module imports the presigner). `presign(client, command, { configuredSeconds, requestedSeconds?, signableHeaders? })` clamps the lifetime to `detection.presignedUrlSeconds` (default 900) and to 24 hours, minimum 1 second. Call sites: alert frame links (`alertService`), reference photo upload URLs (`photoService`), voice upload URLs (`transcriptionProvider`) and the frame link in the Confirmation email (`confirmationHandler`). The Parent upload token is not a link: it works only while its Case is `open` (at most `caseTimeoutMinutes`), and only its hash is stored. The announcement is returned as base64 audio in the confirm response and has no link. No URL is logged: `logger` redacts `url`/`link` fields and URL-shaped values, request logs hold the path without the query string, and a lint-style test (`test/unit/privacy.test.ts`) scans every `logger.*(...)` call in `src/` for URL-like arguments (heuristic: after the message string it flags any identifier containing `url`, and `presign`/`getSignedUrl`).

**Several open Cases.** Cases are independent end to end: Rekognition collections are `safehaven-<caseId>`; Sightings, alerts, dismissals (`dismissedSightings` on the Case item), S3 prefixes (`cases/<caseId>/`) and deletion are all keyed by Case id; timeouts compare each Case's own `createdAt`. Confirming or closing one Case leaves the others untouched (`test/multicase.test.ts`). Dispatch: one Case per Drone. With the shipped single Drone and `dispatchK` 1, the first Case gets the Drone and later Cases wait; when the Case ends the Drone takes the newest waiting Case (ticket 05 rule, `services/fleetSimulator.ts`). The worker's cost caps are global, not per Case (see `worker/README.md`).

**Privacy check.** `powershell -File scripts\verify-privacy.ps1 [-Profile x] [-AmplifyDomain https://...]` makes read-only calls and exits non-zero on FAIL. It uses the default CLI profile because the least-privilege `safehaven` profile cannot read bucket, KMS or IAM settings.

## Model provider adapter

The model is reached only through `services/llm/` (ADR 0004). `worker/safehaven_worker/llm/` implements the same contract in Python; this section is the shared contract document, and `test/fixtures/llm-contract.json` is the shared test vector that `test/unit/llmContract.test.ts` and `worker/tests/test_llm_contract.py` both run (same request shape, same normalised output, no provider mocked).

**Interface** (TypeScript names; the Python methods are `generate_structured` and `generate_text` with the same fields in snake case):

```
generateStructured({ task, systemPrompt, userText, images?: [{ bytes, mime }], jsonSchema, temperature?, maxTokens }) -> parsed JSON
generateText({ task, systemPrompt?, userText, temperature?, maxTokens })                                         -> string
provider: 'nvidia' | 'bedrock'      modelId: string
```

- `task` is a log label and is never sent. `temperature` defaults to `llm.temperature` (0). `mime` is `image/jpeg`, `image/png` or `image/webp`.
- **The adapter only transports.** It returns whatever JSON the model produced. The caller validates it strictly (zod `validateModelPortfolio` in the backend, `validate_score` in the worker) and never accepts invalid JSON or invents a value. The adapter never repairs output.
- **Structured requests.** The system prompt sent to the model is `<systemPrompt>\n\nThe JSON object must conform to this JSON Schema:\n<compact JSON of jsonSchema>` on every provider. NVIDIA structured calls also send `response_format: {"type":"json_object"}` when `llm.nvidia.jsonMode` is true.
- **Response normalisation** (`extractJson`): a leading `<think>...</think>` block is dropped and the text is trimmed. One surrounding markdown code fence is tolerated. Then the text must parse as JSON (`NaN`/`Infinity` are rejected), else `LlmOutputError` with kind `invalid_json`, or `empty` when there is no text (the message carries the finish reason). Nothing else is repaired.
- **Messages (OpenAI-compatible providers).** `[system?, user]`; with images the user content is the images first (`data:<mime>;base64,<data>` URLs) and then one text part. Bedrock uses Converse: the same order, images as `image.source.bytes`.
- **Errors** are `LlmConfigError` (no key, bad config, never retried), `LlmProviderError` (HTTP or SDK failure, with `status` and `retryable`) and `LlmOutputError`. Messages are sanitised (`sanitise`): the API key, bearer tokens, `nvapi-` keys, base64 and data URLs are removed and the text is cut at 300 characters. Request bodies are never included, so images and the key cannot appear in an error or log.
- **Retries.** Retryable: HTTP 408, 429, 5xx, timeouts, network errors (Bedrock: throttling and transient exception names). At most `maxRetries` retries, full-jitter exponential backoff (base 0.5 s, cap 8 s). Anything else surfaces at once. In the worker every attempt, retries included, counts against `worker.maxModelCallsPerMinute` and an exhausted cap raises `CallBudgetExceeded`, which skips the Candidate.
- **Timeouts** are `timeoutSeconds` per attempt.
- **Providers.** `nvidia`: `POST <baseUrl>/chat/completions`, `Authorization: Bearer <key>`. `bedrock`: Converse with the model id from config, region `us-east-1`, SDK retries off (the adapter's retries apply). Optional `llm.nvidia.enableThinking: false` sends `chat_template_kwargs.enable_thinking=false` (reasoning models) and `minOutputTokens` raises `max_tokens`.
- **Selection and startup.** `llm.provider` picks the provider when the config is parsed. An unknown provider, a missing provider block, or a deprecated key that disagrees with its replacement stops the process at startup. A missing API key does not stop startup (a warning is logged) and fails each call with `LlmConfigError: NVIDIA_API_KEY is not set`.
- **API key.** `NVIDIA_API_KEY` environment variable first. When `NODE_ENV=production` or the ECS metadata URI is present (the deployed container), only the environment is used. Otherwise `.secrets/nvidia.env` is read as a local development fallback.
- **What is sent to the model.** Portfolio extraction: the Parent's description text and the language hint. Description score: one Candidate crop and the Portfolio JSON (without `originalText` and `language`). Announcement: the structured Portfolio facts and the Hindi zone label. Never the Parent's email, photo keys, reference photos or the full frame.
- **Backward compatibility.** `bedrock.modelId` and `bedrock.temperature` are deprecated aliases of `llm.bedrock.modelId` and `llm.temperature`; a config with no `llm` section means Bedrock with those keys. `worker.maxBedrockCallsPerMinute` is a deprecated alias of `worker.maxModelCallsPerMinute`.

Check the configured provider with real calls: `powershell -File scripts\verify-llm.ps1` (text, text JSON and image JSON, PASS or FAIL per step, never prints the key). Compare candidate models: `node scripts/compare-nvidia-models.mjs`.

## Voice transcription providers (local Whisper or Amazon Transcribe)

`config/detection.json` `transcription.provider` selects the `TranscriptionProvider` implementation (`transcriptionFactory.ts`): `local-whisper` (default), `amazon-transcribe`, `none`. `enabled: false` always wins. The API contract and the browser flow are the same for all of them.

`LocalWhisperTranscriptionProvider` (`services/transcriptionLocal.ts`): `createUpload` issues the same presigned S3 PUT as the Amazon provider. `start` checks the file (magic bytes, 5 MB), probes the service (`GET /health`, 3 s), then a background task downloads the audio from S3 and POSTs it to `transcription.local.url`. The result sits in an in-memory map keyed by the unguessable job id. `get` returns `IN_PROGRESS`, `COMPLETED` (`text`, `language`, `confidence`) or `FAILED`, hands a finished result over once, and deletes the S3 audio. The audio is also deleted as soon as the service has answered, and unread results expire after `resultTtlSeconds`.

- The job map lives in this process: it assumes one API instance (the Fargate service runs one task). With several instances use `amazon-transcribe` or sticky routing.
- Failures: service not running gives 503 `transcription_unavailable` with `error.reason` `local_service_unreachable` (on `start`). Later failures surface on `get` as 503 with `local_service_timeout` or `local_service_busy`. A recording the service cannot decode gives `FAILED`. A language other than `en` or `hi` (possible if the service allow-list is widened) gives `FAILED` until the Portfolio extractor supports it.
- `GET /api/health` reports `transcriptionProvider` (`local-whisper`, `amazon-transcribe`, `none` or `disabled`).
- `error.reason` is a new optional field on any `AppError` body. It never holds user data.

Switch to Amazon Transcribe: set `"provider": "amazon-transcribe"` in `config/detection.json` (needs the account's Transcribe subscription). No code change.

Tests: `test/transcriptionsLocal.test.ts` starts the real service from `transcriber/.venv` and uses real Polly speech and the real bucket; it skips with a reason if the venv or the models are missing. `test/unit/transcriptionSelection.test.ts` covers provider selection and fail-fast config. `transcriptions.api.test.ts` selects `amazon-transcribe` explicitly.
