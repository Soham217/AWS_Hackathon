# Config

JSON files read at startup by the backend (and later the worker). Invalid or missing keys stop the process with a clear message. Values below are defaults and are tunable without code changes (ADR 0003).

- `aws.json`: resources created by ticket 01, plus `cognito.userPoolId` / `cognito.clientId` written by `scripts/setup-cognito.ps1`. Non-secret. `tables.volunteers` (optional) is the `pk`/`sk` table behind the volunteer response app (`volunteer-app/`); without it the volunteer routes are not mounted.
- `detection.json`: detection and matching settings (below).
- `zones.json`: Patrol Zones as the Parent sees them (ticket 04): `id`, `label.en`, `label.hi`, `center`, `bounds`. Served by `GET /api/zones` and used by `scripts/make-zone-qr.mjs`. The ids must match the zone ids in `simulation.json`. All backend access goes through the single `loadZones()` in `backend/src/utils/zones.ts`, so moving this data into `simulation.json` later is a one-function change.
- `simulation.json`: added by ticket 05 (zones, waypoints, speed, orbit radius, camera).

## detection.json

| Key | Meaning |
| --- | --- |
| `llm.*` | Model provider for Portfolio extraction, the description signal and the Hindi announcement. See "Model provider" below. |
| `bedrock.modelId`, `bedrock.temperature` | **Deprecated** aliases of `llm.bedrock.modelId` and `llm.temperature`, still read (a config with no `llm` section means Bedrock with these keys). If both are present they must agree, else startup fails. |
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
| `transcription.provider` | `local-whisper` (default), `amazon-transcribe` or `none`. Picks the voice-to-text implementation behind the `TranscriptionProvider` seam. An unknown value fails config validation, so the API will not start. Switching to Amazon Transcribe is this one value. |
| `transcription.local.url` | Base URL of the local transcriber service (`transcriber/`). Default `http://127.0.0.1:8765`. Use the sidecar's address when it runs as a second container. |
| `transcription.local.timeoutSeconds` | Longest wait for one transcription call to the service. Default 120. On timeout the poll answers 503 with reason `local_service_timeout`. |
| `transcription.local.resultTtlSeconds` | How long an unread result stays in the API's memory. Default 300. A result is dropped as soon as it is read. |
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
| `worker.detector` | Person detector of the single-process worker: `local` (the YOLO ONNX model at `edge.modelPath`, no AWS call) or `rekognition` (DetectLabels). Optional, defaults to `rekognition`. Shipped: `local`. |
| `worker.personMinConfidence` | Minimum Rekognition confidence (0 to 100) for a Person instance. |
| `worker.cropPaddingFraction` | Padding added on each side of a Candidate box before cropping, as a fraction of the box size. |
| `worker.minCropPixels` | Candidates whose box is smaller than this on the shorter side (pixels) are tracked but not scored. |
| `worker.trackIouThreshold` | Minimum box overlap (IoU) to link a box to an existing Sighting. |
| `worker.trackMaxGapSeconds` | A Sighting unseen for longer than this (loop-clock seconds) ends; the person is a new Sighting if seen again. |
| `worker.casePollSeconds` | How often the worker re-reads open Cases. |
| `worker.maxRekognitionCallsPerMinute`, `worker.maxModelCallsPerMinute` | Hard cost caps. When reached, the frame or Candidate is skipped and a warning is logged. Retries count against the cap. `maxModelCallsPerMinute` (model calls per minute, any provider) is preferred; `worker.maxBedrockCallsPerMinute` is the deprecated alias, still read. If both are present they must agree. |
| `worker.maxRetries` | Retries after throttling or transient service errors (exponential backoff with jitter). |
| `worker.maxFaceCallsPerMinute` | Separate hard cap for the face signal's Rekognition calls (`DetectFaces`, `SearchFacesByImage`, collection create, `IndexFaces`, `ListFaces`). Same behaviour as the other caps. The worst-case Rekognition total is `maxRekognitionCallsPerMinute` + this. |
| `worker.sightingHistoryFrames` | Scored frames kept on a Sighting item (at least `window.size`). |

## detection.json: edge keys (split pipeline)

Read by the Python worker (`worker/`); the backend ignores them. Edge mode makes no AWS call; the cloud
mode uses the same AWS resources as the monolith.

| Key | Meaning |
| --- | --- |
| `edge.modelPath` | YOLO ONNX model run on the edge (COCO person class 0). Empty until the team supplies it; edge mode refuses to start while it is empty. Relative paths resolve from the repository root. Nothing is downloaded. |
| `edge.modelFormat` | Output layout of the ONNX file: `yolov8` (attributes first) or `yolov5` (anchors first, with objectness). |
| `edge.inputSize` | Square model input in pixels (default 640). Frames are letterboxed to it and boxes mapped back. |
| `edge.confidence` | Minimum person score (0 to 1) kept by the edge detector. |
| `edge.nmsIou` | Overlap threshold (0 to 1) of the edge detector's non-maximum suppression. |
| `edge.normalizedBoxes` | `true` when the ONNX output coordinates are 0..1 instead of input pixels (some exports normalise; Ultralytics ones usually use pixels). |
| `edge.spoolDir` | Directory of the crop spool between edge and cloud (relative paths resolve from the repository root). |
| `edge.spoolMaxMessages` | The spool drops its oldest message beyond this count. |
| `edge.pollSeconds` | Cloud side: idle wait between spool checks. |
| `edge.batchSize` | Cloud side: messages taken per step. |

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
| `worker.maxModelCallsPerMinute` (alias `maxBedrockCallsPerMinute`) | worker `CallLimiter("model")`, applied to every model provider attempt | Same, for model calls (NVIDIA or Bedrock), shared by all Cases. | `test_multicase.py::test_model_call_cap_is_global...` |
| `worker.maxFaceCallsPerMinute` | worker `CallLimiter("rekognition-faces")` | Same, for the face signal's Rekognition calls. | `test_cost_knobs.py` (wiring), `test_face.py` |
| `worker.maxRetries` | worker `call_with_retry` | Retries after throttling; every retry counts against its cap. | `test_scorer_and_limits.py::TestRetry` |
| `timeouts.checkSeconds` | backend timeout service | How often expired Cases are closed. | `backend/test/decisions.api.test.ts` |
| `presignedUrlSeconds`, `audit.retentionHours` | backend | Link and audit lifetime (privacy, not spend). | `presign.aws.test.ts`, `audit.test.ts` |

## Model provider (`llm`, ADR 0004)

The vision and language model sits behind an adapter (`backend/README.md`, "Model provider adapter"). Amazon Bedrock invoke is blocked on the account, so the build runs on a hosted model: OpenRouter by default (free vision model), with the NVIDIA-hosted API as the other OpenAI-compatible option. Switching is one line: set `llm.provider` to `"openrouter"`, `"nvidia"` or `"bedrock"`.

| Key | Meaning |
| --- | --- |
| `llm.provider` | `openrouter` (now), `nvidia` or `bedrock`. Any other value stops startup. |
| `llm.temperature` | Sampling temperature, default 0 (alias: `bedrock.temperature`). |
| `llm.openrouter.modelId` | OpenRouter model id. Shipped: `google/gemma-4-26b-a4b-it:free` (free vision model; free models are rate limited, the retries ride it out). |
| `llm.openrouter.baseUrl` | OpenAI-compatible base URL. Default `https://openrouter.ai/api/v1`. |
| `llm.openrouter.timeoutSeconds`, `llm.openrouter.maxRetries` | Per-attempt timeout (120) and retries on 429, 5xx, timeouts (3, with backoff). |
| `llm.openrouter.jsonMode` | Send `response_format: json_object` on structured calls (default false: not every free model supports it; the JSON is extracted from the text anyway). |
| `llm.nvidia.modelId` | NVIDIA model id. Default `nvidia/nemotron-3.5-super-vl-120b-a12b`. |
| `llm.nvidia.baseUrl` | OpenAI-compatible base URL. Default `https://integrate.api.nvidia.com/v1`. |
| `llm.nvidia.timeoutSeconds`, `llm.nvidia.maxRetries` | Per-attempt timeout (60) and retries on 429, 5xx, timeouts (2, with backoff). |
| `llm.nvidia.jsonMode` | Send `response_format: json_object` on structured calls (default true). |
| `llm.nvidia.enableThinking` | `false` sends `chat_template_kwargs.enable_thinking=false`. Omit for the model default. Shipped as `false` (see the comparison). |
| `llm.nvidia.minOutputTokens` | Optional floor for `max_tokens` (reasoning models spend tokens on thinking). |
| `llm.bedrock.modelId` | Bedrock model id, `us.amazon.nova-2-lite-v1:0` (alias: `bedrock.modelId`). |
| `llm.bedrock.region` | `us-east-1`. |
| `llm.bedrock.timeoutSeconds`, `llm.bedrock.maxRetries` | As for nvidia. |

**API keys.** `OPENROUTER_API_KEY` (or `NVIDIA_API_KEY`) from the environment. Local development only: the gitignored `.secrets/.env` for OpenRouter and `.secrets/nvidia.env` for NVIDIA when the variable is unset; never read in the deployed container. The keys are never logged, written to config or sent anywhere but the provider.

**Privacy.** On the hosted providers, Portfolio text and Candidate crops (people seen in the footage, possibly bystanders and children) are sent to the provider's cloud instead of staying in the project's AWS account. The Parent's email, photo keys and reference photos are never sent. We have not reviewed the providers' retention or training terms for their APIs. Use them for development and the demo with synthetic or consenting subjects. See ADR 0004 and `WRITEUP.md`.

### NVIDIA model comparison (real calls, 2026-12-19)

Tasks: (1) **text JSON**: Hindi `लाल जैकेट और नीला बैग वाला छह साल का लड़का` and an English description to the Portfolio JSON, 2 runs each at temperature 0; (2) **image JSON**: the description scorer on a CC0 photo (brown hoodie, red backpack) against a matching and a non-matching description. Candidates from the account's `/v1/models`: `nvidia/nemotron-3.5-super-vl-120b-a12b`, `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`, `google/gemma-3-12b-it`, `google/gemma-3-4b-it`, plus `qwen/qwen4-35b-a3b` from the same list.

| Model | Image input | Text JSON valid | Hindi: red jacket, blue bag, six | Latency, thinking default | Latency, thinking off |
| --- | --- | --- | --- | --- | --- |
| `nvidia/nemotron-3.5-super-vl-120b-a12b` | not confirmed (image outage, see note); named a vision-language model | 8 of 8 | correct 4 of 4 | 8 to 13 s (700 to 1300 reasoning tokens) | 1.1 to 1.4 s, correct 2 of 2 |
| `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` | not confirmed (image outage, see note); described as multimodal | 8 of 8 | red jacket right, blue bag not always in `backpack` | 5 to 17 s | 1.2 to 2.0 s, correct 2 of 2 |
| `qwen/qwen4-35b-a3b` | not confirmed (image outage, see note) | 8 of 8 | correct 4 of 4 | 3 to 5 s | 1.0 to 2.0 s |
| `google/gemma-3-12b-it`, `google/gemma-3-4b-it` | not usable | HTTP 404 "Function ... Not found for account": not enabled for this API key | n/a | n/a | n/a |

All JSON answers parsed, with `response_format: json_object` and without it. **Image note:** during the whole test window every image request, for every model and for a plain landscape crop too, was rejected by NVIDIA with `503 content safety screening is temporarily unavailable` (a platform outage, not a model or request-format problem; plain text calls worked throughout). So **attribute accuracy on images could not be measured**, and the image-based tests skip with that exact error. The default is therefore chosen on the text results plus the model's description: `nvidia/nemotron-3.5-super-vl-120b-a12b` is the only candidate named as a vision-language model, it matched the best text results, and turning thinking off cut latency from about 10 s to about 1.2 s without changing the Hindi answers (the scorer runs once per Candidate per frame, so latency matters). Re-run `node scripts/compare-nvidia-models.mjs` (text and image) once the image path is back and change `llm.nvidia.modelId` if another model scores the photo better. Reasoning models at the default can also return empty text when `max_tokens` is exhausted by thinking: keep `enableThinking: false`, or set `minOutputTokens`.

## Voice transcription model (`transcription`, local Whisper)

The service in `transcriber/` chooses models by environment variables (`TRANSCRIBER_*`, see `transcriber/README.md`); this file only tells the API where the service is. Measured on this development machine (Intel i5-1235U, 7.7 GB RAM, no GPU, on battery power, which throttles the CPU; expect 2 to 3 times faster when plugged in). Test speech: Amazon Polly Hindi (Kajal) and English (Joanna, Kajal en-IN), plus a real 1947 human Hindi recording (public domain, Wikimedia Commons). Full table and method: `transcriber/README.md`.

| Model (int8, CPU) | Download | Hindi WER on test sentences | Real Hindi clip, hi vs en | Time for a 13 s clip |
|---|---|---|---|---|
| Whisper small | 464 MB | 0.30 / 0.31 | correct | 9 to 17 s |
| Whisper medium | 1.46 GB | 0.30 / 0.23 | correct | 28 to 68 s |
| Whisper large-v3-turbo | 1.55 GB | 0.30 / 0.23 | wrong (English) | 36 to 45 s |
| Whisper large-v3 | 2.95 GB | 0.30 / 0.11 | correct only with the allow-list (raw top was Urdu) | 65 to 197 s |
| collabora/faster-whisper-small-hindi (Hindi only) | 465 MB | **0.00 / 0.03** | n/a (forced Hindi) | 10 to 15 s |
| vasista22 whisper-hindi-small (IndicWhisper, Hindi only) | 462 MB | 0.10 / 0.11 | n/a | 11 to 15 s |

Chosen default: Whisper `base` identifies the language (restricted to the allow-list `hi,en`), Whisper `small` transcribes English, the Hindi fine-tune transcribes Hindi. All int8 on CPU, about 1.1 GB of RAM at peak, 12 to 18 s for a 12 to 13 s clip on this machine.
