# Config

JSON files read at startup by the backend (and later the worker). Invalid or missing keys stop the process with a clear message. Values below are defaults and are tunable without code changes (ADR 0003).

- `aws.json`: resources created by ticket 01, plus `cognito.userPoolId` / `cognito.clientId` written by `scripts/setup-cognito.ps1`. Non-secret.
- `detection.json`: detection and matching settings (below).
- `zones.json`: Patrol Zones as the Parent sees them (ticket 04): `id`, `label.en`, `label.hi`, `center`, `bounds`. Served by `GET /api/zones` and used by `scripts/make-zone-qr.mjs`. The ids must match the zone ids in `simulation.json`. All backend access goes through the single `loadZones()` in `backend/src/utils/zones.ts`, so moving this data into `simulation.json` later is a one-function change.
- `simulation.json`: added by ticket 05 (zones, waypoints, speed, orbit radius, camera).

## detection.json

| Key | Meaning |
| --- | --- |
| `bedrock.modelId` | Bedrock model for Portfolio extraction and the description signal. Default Nova 2 Lite. |
| `bedrock.temperature` | Sampling temperature. Keep 0 for repeatable output. |
| `weights.face`, `weights.description` | Blend weights of the face and description signals in the Match Score. Must sum to 1. |
| `matchThreshold` | Match Score (0 to 100) a frame needs to count as a pass. |
| `minFaceSimilarity` | Face similarity (0 to 100) below which the face signal is dropped. |
| `window.size`, `window.requiredPasses` | A Match Alert needs `requiredPasses` passing frames among the last `size` frames of one Sighting. |
| `analysisFps` | Frames per second analysed while a Case is open. |
| `caseTimeoutMinutes` | Minutes after which an open Case times out. Also sets the Case `expiresAt` TTL. |
| `timeouts.checkSeconds` | How often (seconds, default 15) the backend closes open Cases older than `caseTimeoutMinutes` as `timed_out`. Uses `createdAt`, not DynamoDB TTL. |
| `faceQuality.minFacePixels` | Smallest usable face size in pixels. |
| `faceQuality.minSharpness`, `minBrightness` | Rekognition quality limits (0 to 100) for a usable face. |
| `faceQuality.maxPoseYaw` | Largest head turn in degrees for a usable face. |
| `faceQuality.minConfidence` | Smallest Rekognition face detection confidence (0 to 100) for a usable face. |
| `faceQuality.cropPaddingFraction` | Padding around the face box (fraction of its size per side) in the crop sent to `SearchFacesByImage`. |
| `presignedUrlSeconds` | Lifetime of presigned links: reference photo upload URLs and alert links. |
| `securityEmail` | Event security address for Confirmation emails. Empty until filled in. |
| `announcementLanguage` | Language of the announcement (`hi`). |
| `pollyVoice` | Polly voice for the announcement (`Kajal`). Engine and language come from `aws.json` `polly` (`neural`, `hi-IN`). |
| `transcription.enabled` | Ticket 12. `false` switches voice input off: the API answers 503 `transcription_unavailable` and the page tells the Parent to type. Default `true`. |
| `notifications.sesSenderEmail` | Ticket 10. Sender address for the Parent's Confirmation email, sent with Amazon SES `SendEmail`. Must be a verified SES identity. While the account is in the SES sandbox (it is today) the recipient must be verified too, so a Parent address that is not verified fails with the real SES error. Empty = the Parent email is skipped and reported as `skipped: sender not configured`. |
| `securityEmail` (note) | Display and logging only. The security email is sent through the SNS topic `safehaven-alerts` to its confirmed subscriptions, not to this address. |

## simulation.json

Drives the Drone simulator (ticket 05). Validated at startup (`utils/config.ts`); zone ids must also match `zones.json` (the backend refuses to start otherwise). Change any value and restart: no code change.

| Key | Meaning |
| --- | --- |
| `venue.name`, `venue.bounds` | Venue name and map bounds (`south`, `west`, `north`, `east`). All zone points must lie inside. |
| `zones[].id`, `label` | Patrol Zone id (same ids as `zones.json`) and display name. |
| `zones[].polygon` | Zone outline, at least 3 `{lat, lng}` points. Its centroid is the fallback last-seen point for a Case that gives only a zone. |
| `zones[].waypoints` | Patrol loop, at least 2 `{lat, lng, altitudeMeters}` points, flown in order and wrapped. |
| `drones[].id`, `homeZone`, `speedMetersPerSecond` | One entry per Drone. It patrols the loop of `homeZone`. |
| `orbitRadiusMeters`, `orbitAltitudeMeters` | Radius and altitude of the orbit around a last-seen point. |
| `maxClimbMetersPerSecond` | Altitude change rate limit. |
| `dispatchK` | Number of nearest available Drones sent to each Case. |
| `tickSeconds` | Simulation step and update period (1 = 1 Hz). |
| `reconcileSeconds` | How often the simulator re-reads open Cases from DynamoDB to catch timeouts and Cases it was not told about. |
| `camera.pitchDegrees`, `horizontalFovDegrees`, `verticalFovDegrees` | Camera model for location estimation (90 = straight down). |
| `locationError.positionErrorMeters` | Ticket 08 (read by the worker only). Assumed error of the Drone GPS position, metres (default 3). |
| `locationError.headingErrorDegrees` | Assumed heading error, degrees (default 5). Rotates the ground offset. |
| `locationError.altitudeErrorMeters` | Assumed altitude error, metres (default 2). Scales the ground offset. |

## detection.json: video and worker keys (ticket 06)

Read by the Python worker (`worker/`); the backend ignores them.

| Key | Meaning |
| --- | --- |
| `video.path` | Pre-recorded footage played in a loop. Empty until the footage is supplied; the worker refuses to start while it is empty. Relative paths resolve from the repository root. Recommended: ootage/demo.mp4 (copied into the image by deploy/Dockerfile). Check a clip first with scripts\check-footage.ps1; see demo/README.md. |
| `worker.personMinConfidence` | Minimum Rekognition confidence (0 to 100) for a Person instance. |
| `worker.cropPaddingFraction` | Padding added on each side of a Candidate box before cropping, as a fraction of the box size. |
| `worker.minCropPixels` | Candidates whose box is smaller than this on the shorter side (pixels) are tracked but not scored. |
| `worker.trackIouThreshold` | Minimum box overlap (IoU) to link a box to an existing Sighting. |
| `worker.trackMaxGapSeconds` | A Sighting unseen for longer than this (loop-clock seconds) ends; the person is a new Sighting if seen again. |
| `worker.casePollSeconds` | How often the worker re-reads open Cases. |
| `worker.maxRekognitionCallsPerMinute`, `worker.maxBedrockCallsPerMinute` | Hard cost caps. When reached, the frame or Candidate is skipped and a warning is logged. Retries count against the cap. |
| `worker.maxRetries` | Retries after throttling or transient service errors (exponential backoff with jitter). |
| `worker.maxFaceCallsPerMinute` | Separate hard cap for the face signal's Rekognition calls (`DetectFaces`, `SearchFacesByImage`, collection create, `IndexFaces`, `ListFaces`). Same behaviour as the other caps. The worst-case Rekognition total is `maxRekognitionCallsPerMinute` + this. |
| `worker.sightingHistoryFrames` | Scored frames kept on a Sighting item (at least `window.size`). |

## Audit and link lifetimes (ticket 11)

| Key | Meaning |
| --- | --- |
| `audit.retentionHours` | Hours an audit row lives before DynamoDB TTL removes it (`expiresAt = now + this`). Optional, default 24, must be above 0 and at most 24 (ADR 0002). |
| `presignedUrlSeconds` (note) | Cap for every presigned link (alert frames, photo and audio uploads, the email frame link). The backend also never goes above 24 hours, and requests for a longer lifetime are clamped (`backend/src/utils/presign.ts`). |

## Cost knobs

Every setting that limits spend, where it is read, and the test that shows it is enforced. Caps are global for the whole process, so adding open Cases never raises them.

| Knob (`detection.json`) | Read by | Effect | Test |
| --- | --- | --- | --- |
| `analysisFps` | worker `FrameSampler` | Ceiling on analysed frames per second while any Case is open. One DetectLabels call per frame, shared by all open Cases. | `worker/tests/test_aws.py::test_open_case_analyses_frames_at_analysis_fps`, `test_cost_knobs.py` |
| `caseTimeoutMinutes` | backend case service, timeout service; worker through the Case `expiresAt` | Sets `expiresAt` (TTL and the worker's stop), and the timeout closes each open Case once its own `createdAt` is older. A closed Case is no longer analysed. | `backend/test/costknobs.test.ts`, `multicase.test.ts` (timeout per Case) |
| `worker.maxRekognitionCallsPerMinute` | worker `CallLimiter("rekognition")` | Sliding 60 s cap on DetectLabels attempts (retries included) for all Cases together. | `test_multicase.py::test_rekognition_cap_is_global...` |
| `worker.maxBedrockCallsPerMinute` | worker `CallLimiter("bedrock")` | Same, for Bedrock Converse calls, shared by all Cases. | `test_multicase.py::test_bedrock_cap_is_global...` |
| `worker.maxFaceCallsPerMinute` | worker `CallLimiter("rekognition-faces")` | Same, for the face signal's Rekognition calls. | `test_cost_knobs.py` (wiring), `test_face.py` |
| `worker.maxRetries` | worker `call_with_retry` | Retries after throttling; every retry counts against its cap. | `test_scorer_and_limits.py::TestRetry` |
| `timeouts.checkSeconds` | backend timeout service | How often expired Cases are closed. | `backend/test/decisions.api.test.ts` |
| `presignedUrlSeconds`, `audit.retentionHours` | backend | Link and audit lifetime (privacy, not spend). | `presign.aws.test.ts`, `audit.test.ts` |
