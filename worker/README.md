# worker

Python video worker. It plays a pre-recorded video in a loop and, while at least one Case is open, finds people in sampled frames, follows them as Sightings, scores each Candidate against the Portfolio and raises Match Alerts (description signal plus, when the Case has a reference photo, the face signal).

It can run as one process or split in two: `python -m safehaven_worker edge` runs on the drone and sends only human crops, `python -m safehaven_worker cloud` scores them against open Cases (see "Edge/cloud split").

It talks to DynamoDB, S3 and Rekognition directly with boto3, and to the model provider through the adapter in `safehaven_worker/llm/` (config `llm.provider`: OpenRouter or NVIDIA-hosted now, Amazon Bedrock later; contract in `backend/README.md`, "Model provider adapter", ADR 0004). There is no internal HTTP API and no shared secret. The backend only reads the results (`GET /api/alerts`).

## Setup (Windows PowerShell)

```powershell
cd worker
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt   # Python 3.14 has wheels for everything pinned
$env:AWS_PROFILE = 'safehaven'
```

Pinned in `requirements.txt`: boto3, numpy, opencv-python-headless. (`pip.exe` is blocked by Application Control on this machine; always use `python -m pip`.)

## Run

```powershell
# 1. set video.path in config/detection.json (relative paths resolve from the repo root)
$env:AWS_PROFILE = 'safehaven'
.\.venv\Scripts\python.exe -m safehaven_worker
```

Split mode (two terminals; the edge needs `edge.modelPath` set to a YOLO ONNX file and makes no AWS call,
the cloud needs the same AWS access as the monolith):

```powershell
.\.venv\Scripts\python.exe -m safehaven_worker edge    # drone side: detects people, writes crops to edge.spoolDir
.\.venv\Scripts\python.exe -m safehaven_worker cloud   # cloud side: scores the crops against open Cases
```

Exit code 2 and a logged reason if the config is invalid, `video.path` is empty or the file cannot be opened (edge mode also exits 2 when `edge.modelPath` is empty or missing). Ctrl+C or SIGTERM stops it cleanly and logs the real API call counts. Logs are JSON lines on stdout. Image bytes, emails and description text are never logged.

## Running without Rekognition

The shipped config runs the single-process worker with no Rekognition call:

- `worker.detector: "local"` in `config/detection.json` finds people with the YOLO ONNX model at `edge.modelPath`
  (`worker/tmp/yolov8n.onnx`, gitignored). Export it once with Ultralytics:
  `pip install ultralytics onnx && yolo export model=yolov8n.pt format=onnx imgsz=640 opset=12`, then copy
  `yolov8n.onnx` to `worker/tmp/`. Ultralytics exports pixel boxes, so `edge.normalizedBoxes` is `false`.
- `RECOGNITION_API_URL` (for example `http://127.0.0.1:8000`, see `recognition-api/README.md`) makes the face
  signal use only the self-hosted ArcFace API: reference photos go to `/enroll`, Candidate crops to `/match`.
  No face collection is created and the DetectFaces quality gate is not applied; ArcFace's `face_found` is the gate.
- The description score needs a vision model: `llm.provider` is `nvidia` (key `NVIDIA_API_KEY`, from the
  environment, `.secrets/nvidia.env` or `.secrets/.env`).

```bash
RECOGNITION_API_URL=http://127.0.0.1:8000 .venv/bin/python -m safehaven_worker
```

## Tests

```powershell
$env:AWS_PROFILE = 'safehaven'
.\.venv\Scripts\python.exe -m pytest -q -rs      # unit tests plus real Rekognition / S3 / DynamoDB tests
.\.venv\Scripts\python.exe -m pytest -q -k "not aws"   # offline unit tests only
.\.venv\Scripts\python.exe -m pip_audit -r requirements.txt
```

`tests/test_aws.py` downloads one public-domain photo (Wikimedia Commons, "Boy Scout directing pedestrian traffic, Seattle, ca 1925") into `worker/tmp/` (gitignored) and skips with a message when offline. Tests that need a model answer make real calls through the adapter and skip with the exact provider error if the call is blocked (today the NVIDIA image path answers `503 content safety screening is temporarily unavailable`). `tests/test_llm_*.py` cover the adapter: shared contract vectors, provider selection, key loading, retries, and real NVIDIA calls (skipped without `NVIDIA_API_KEY`).

## Loop semantics

- **Playback**: the video position is `loopClock mod duration`, where `loopClock` is monotonic seconds since the worker started. The video therefore keeps looping on its native timeline with or without open Cases. Nothing is decoded while idle.
- **Sampling**: grid points are `k / analysisFps` on the loop clock. A frame is decoded and analysed at a grid point only while a Case is open. If processing falls behind, missed grid points are skipped, never queued, so `analysisFps` is a ceiling.
- **Open Cases**: `safehaven-cases` is scanned every `worker.casePollSeconds`. A Case counts as open when `status == open` and `expiresAt` is in the future (DynamoDB TTL can lag by hours).
- **No open Case**: no S3, Rekognition or model call is made. Only the DynamoDB poll runs.
- **Per analysed frame**: JPEG-encode, upload to every open Case's prefix, one Rekognition `DetectLabels` call (shared by all Cases), IoU tracker, then for each Person box (not smaller than `worker.minCropPixels`) and each open Case: crop, upload, one model call (`DescriptionScorer`, image plus Portfolio JSON), the face signal (see below), match decision, Sighting write, and a Match Alert plus annotated frame when the window rule holds.
- **Wrap**: when the video wraps, tracks are reset because the scene jumps.
- **After an alert**: the Sighting is not scored again (cost). A Sighting listed in the Case's `dismissedSightings` is never scored or alerted again.

## Edge/cloud split (edge sends only humans)

`python -m safehaven_worker edge` is the drone side and `python -m safehaven_worker cloud` is the
matching side. They talk through the file spool `edge.spoolDir` (`spool.py`), a bounded FIFO of
`<capturedMs>-<sightingId>-<random>.json` plus the same stem as `.jpg`.

- **Edge** (`edge.py`): samples the looping video exactly like the monolith, runs `LocalPersonDetector`
  (a YOLO ONNX model through OpenCV DNN, no AWS call), tracks people with the same IoU tracker and writes
  one padded person crop per track. The message carries the Sighting id, capture time, video time, loop
  index, box and frame size. It carries no Case id: the drone does not know which child is missing, and
  the full frame is never written. The spool drops the oldest message when full, so a live feed never
  blocks on a slow consumer.
- **Cloud** (`cloud.py`): takes messages in capture order. For every open Case it uploads the crop to
  `cases/<caseId>/crops/<ts>-<sightingId>.jpg`, then runs the same `CandidateScorer` as the monolith
  (model description signal, face signal, match decision, window rule), writes Sightings and raises
  Match Alerts. With no open Case the messages are acknowledged and dropped, like the monolith analysing
  nothing while idle.
- **Privacy**: crowd frames never leave the drone; only crops of people the local detector found do.
- **Consequences**: the cloud side never has the full frame. A Match Alert's annotated image is the crop
  with a label (`imaging.annotate_label`) and the Sighting's `frameKey` points at the crop. Location
  estimation still works because the message carries the box and the frame size.
- **Model**: the team supplies a YOLOv8 or YOLOv5 ONNX file (COCO person class 0) at `edge.modelPath`.
  Nothing is downloaded at runtime. Edge mode refuses to start while it is empty. Set
  `edge.normalizedBoxes` when the export outputs 0..1 coordinates instead of input pixels.
- One writer (the drone) and one reader (the cloud worker) per spool directory are assumed.

## Cost caps and errors

`worker.maxRekognitionCallsPerMinute` and `worker.maxModelCallsPerMinute` (model calls per minute, any provider; the old key `worker.maxBedrockCallsPerMinute` still works as an alias) are sliding 60 second caps over every attempt, including retries. At the cap the frame or Candidate is skipped with a warning. Throttling and transient errors (HTTP 429, 5xx, timeouts, network errors; Bedrock `ThrottlingException`, `ServiceUnavailableException`, `ModelTimeoutException` and similar) are retried up to `worker.maxRetries` times with jittered exponential backoff. botocore's own retries are off, so the counts are exact. Any other error (for example a rejected key or a provider outage) is logged with its real message and the candidate is skipped; nothing is invented. The model answer is validated strictly (`scorer.validate_score`); off-schema output is rejected.

Face calls have their own cap, `worker.maxFaceCallsPerMinute` (default 120). Worst case at defaults: 90 + 120 Rekognition and 60 model calls per minute. A Case without usable reference faces makes no face calls.

Worst case for detection and scoring alone at defaults: 90 Rekognition and 60 model calls per minute. With one open Case and analysis at 1 fps the normal load is at most 60 and about (people per frame x 60).

## Face signal (ticket 07, `face.py`)

- **Reference faces**: the first time the worker sees an open Case with `photoKeys` and no `faceCollectionId`, it creates the Rekognition collection `<aws.json rekognitionCollectionPrefix><caseId>` (`safehaven-<caseId>`), reads each reference photo from S3 and calls `IndexFaces` (`ExternalImageId` = S3 key with `/` replaced by `:`, `MaxFaces` 5, quality filter AUTO; the largest faces come first, all indexed faces are kept and a photo with several faces is logged). It then writes `faceCollectionId` and `referenceFaceCount` onto the Case item (conditional on the Case still existing). Restarts are safe: the Case item is read first; if the collection exists but the item lacks the fields, `ListFaces` shows which photos are indexed and only the missing ones are indexed. A failed attempt retries after 30 seconds. `referenceFaceCount` 0 means description only.
- **Quality gate**: `DetectFaces` (`Attributes=['ALL']`) runs on the Candidate crop (the padded person crop), not on the whole frame. The largest face is usable only if its shorter side is at least `faceQuality.minFacePixels` px, `Confidence` >= `minConfidence`, `Quality.Sharpness` >= `minSharpness`, `Quality.Brightness` >= `minBrightness` and `abs(Pose.Yaw)` <= `maxPoseYaw`.
- **Comparison**: the usable face is cut out of the crop with `faceQuality.cropPaddingFraction` padding and sent to `SearchFacesByImage` (`MaxFaces` 1, `FaceMatchThreshold` 0, so the top similarity is always returned). That value is `faceSimilarity`. One code path serves one or many reference photos. `InvalidParameterException` (no face found) makes the face not usable; throttling is retried with bounded backoff; any other error is logged and the face is not usable.
- **Decision**: `faceSimilarity` is stored raw (also when below `minFaceSimilarity`); `faceUsed` says whether the decision counted it. A Candidate with a usable face is searched once per Case; `DetectFaces` is shared by all Cases for the same Candidate and frame.
- **Cleanup**: `face.delete_case_face_collection(case_id)` deletes the collection (returns False if there was none). Ticket 10 calls it on Confirmation, close and timeout. IAM actions the worker needs: `rekognition:DetectFaces`, `SearchFacesByImage`, `CreateCollection`, `IndexFaces`, `ListFaces`, `DeleteCollection`, plus `dynamodb:UpdateItem` on `safehaven-cases` and `s3:GetObject` on `cases/*/reference/*`.
- Rekognition is less reliable on children, and the face signal is never decisive: a person confirms every alert.

## Data contracts (for tickets 07 to 10)

S3 keys (bucket `safehaven-data-...`, KMS default encryption; `<ts>` is capture time in epoch milliseconds, 13 digits):

```
cases/<caseId>/frames/<ts>.jpg
cases/<caseId>/crops/<ts>-<sightingId>.jpg
cases/<caseId>/annotated/<ts>-<sightingId>.jpg
```

`safehaven-sightings` (key `caseId`, `sightingId`). One item per Case and Sighting; the `sightingId` is the tracker id (12 hex chars) and is the same for every Case that sees that person:

```
{ caseId, sightingId, firstSeen, lastSeen (ISO), lastBox: {left, top, width, height} (0-1),
  frames: [{ capturedAt, videoTimestampSeconds, matchScore, descriptionScore, faceSimilarity|null,
             faceUsed, pass, frameKey }]  (last worker.sightingHistoryFrames),
  alertId?, expiresAt (epoch s) }
```

`safehaven-match-alerts` (key `caseId`, `alertId`):

```
{ caseId, alertId, sightingId, matchScore, signals: { descriptionScore, faceSimilarity|null, faceUsed },
  reasoning, attributes: [{ name, expected, observed, match: true|false|"unknown" }],
  annotatedFrameKey, frameKey, videoTimestampSeconds, box: {left, top, width, height}, capturedAt,
  createdAt, status: "pending", expiresAt,
  location: { lat, lng, errorRadiusMeters, droneId, droneAltitudeMeters, estimatedAt } | null, locationReason? }
```

`expiresAt` is the Case's `expiresAt`, capped at 24 hours (ADR 0002). Ticket 09 changes `status` to `confirmed` or `dismissed`.

`dismissedSightings` on the Case item (written by ticket 09, read by the worker): a list or string set of `sightingId`s (a map keyed by sightingId also works). Add the id when dismissing; the worker stops scoring that Sighting for that Case within `worker.casePollSeconds`.

Functions to extend:

- Ticket 07 (face signal): done, in `face.py` (see Face signal). `decision.py` is unchanged.
- Ticket 08 (location, done): see "Location estimate" below.
- Ticket 10 (confirmation): delete the `cases/<caseId>/` S3 prefix and the Case's items in both tables.

## Location estimate (ticket 08)

`Store.put_alert` calls `drone_track.DroneLocator.locate(caseId, capturedAt, box, frame_size)` and writes `location` on the alert before the write. When no estimate can be made the alert is still stored with `location: null` and a `locationReason` (for example `Drone drone-1 has no position sample that old (...)`). A position is never invented.

- **Drone**: the `safehaven-drones` item whose `assignedCaseId` is the Case is tried first, then any other Drone (lowest id first) whose `track` covers `capturedAt`. `track` is the backend's last 10 samples; `drone_track.interpolate_snapshot` is a port of the backend `interpolateSnapshot` (linear between samples, heading from the earlier sample, up to 2 s past the newest sample, otherwise a `TrackError`). `tests/test_location.py` pins it to values produced by the TypeScript code and, when `backend/dist` is built, runs the TypeScript code through node and compares.
- **Projection** (`location.py`, pure): flat ground at altitude 0, ideal pinhole camera, no lens distortion. The ray through the box centre uses `config/simulation.json` `camera.pitchDegrees` (90 = straight down, image top = Drone heading) and the two field-of-view angles, and meets the ground at `altitude / -up`. The east/north offset (rotated by heading, clockwise from north) is converted to lat/lng with the same earth radius as the backend. A ray at or above the horizon gives no location and a reason.
- **Error radius** (metres): root sum of squares of one pixel's ground footprint (needs the frame size, which the pipeline passes), half the box's ground diagonal, `locationError.positionErrorMeters`, the effect of `locationError.headingErrorDegrees` (ground distance x angle) and of `locationError.altitudeErrorMeters` (offset recomputed at altitude +/- error). It grows with altitude.
- `lat`/`lng` are stored with 7 decimals (the generic 4-decimal rounding of other floats would be about 11 m).
- The Drone positions come from the simulated GPS provider, so this is an estimate on simulated data.
## Several open Cases (ticket 11)

All open Cases are served by one process and one frame loop. Per frame the worker uploads the frame to each Case's prefix, calls `DetectLabels` once (shared), tracks people once, then scores each Candidate once per open Case against that Case's own Portfolio. Sightings (`caseId` + `sightingId`), alerts, dismissals (`dismissedSightings` of that Case), S3 keys (`cases/<caseId>/...`) and face collections (`safehaven-<caseId>`) are per Case; the Sighting id is the same for every Case that sees the person. The cost caps are global: `maxRekognitionCallsPerMinute`, `maxModelCallsPerMinute` and `maxFaceCallsPerMinute` are one sliding-window limiter each for the whole worker, so three open Cases still make at most the capped number of calls per minute (more Cases just means more Candidates skipped with a warning at the cap). Normal model call load is roughly `people per frame x open Cases x analysisFps x 60` calls per minute, so the cap, not the Case count, bounds the cost. Tests: `tests/test_multicase.py` (real Rekognition, S3 and DynamoDB; the model-dependent test skips with the exact provider error if the call is blocked).
