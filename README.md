# Milap — Intelligent Aerial Search & Child Identification Platform

> *"So every child has a safer way home."*

Milap is a full-stack, drone-assisted missing child detection system built for crowded public events like winter fairs and melas. When a child goes missing, a parent scans a QR code, submits a description and photo, and Milap dispatches drones to search the venue — using AI to identify and reunite the child with their family.

Built for the AWS Hackathon.

---

## Architecture

```
frontend/           React + Vite + Tailwind CSS
                      /report   → Parent intake (QR-code target, public)
                      /console  → Central Coordinator dashboard (authority only)

backend/            TypeScript + Express API
                      Drone fleet simulator (in-process)
                      LLM portfolio extraction (custom OpenAI-compatible endpoint)
                      Photo upload proxy (backend→S3, bypasses browser CORS)

worker/             Python video worker
                      OpenCV frame extraction + person detection (YOLO ONNX)
                      Face recognition (ArcFace via self-hosted recognition-api)
                      Description scoring via LLM vision
                      Writes Sightings + Match Alerts to DynamoDB

recognition-api/    Self-hosted ArcFace face recognition (FastAPI + InsightFace)
                      CPU-only, no GPU required
                      POST /enroll  — reference photo → 512-dim embedding
                      POST /match   — embedding + candidate crop → similarity 0–100

config/             aws.json, detection.json, simulation.json, zones.json
deploy/             EC2 single-instance deploy (two URLs: public + authority)
scripts/            QR code generator, AWS verification, smoke tests
footage/            Demo video clip (gitignored, place here before running worker)
```

### AWS services used

| Service | Purpose |
|---------|---------|
| **Amazon DynamoDB** | Cases, Sightings, Match Alerts, Drones, Audit Log |
| **Amazon S3** | Reference photos, annotated frames, audio announcements |
| **Amazon Rekognition** | Person detection (DetectLabels), face matching (SearchFacesByImage) |
| **Amazon Bedrock** | Description scoring (Nova 2 Lite via cross-region inference profile) |
| **Amazon Transcribe** | Voice description → text (English + Hindi) |
| **Amazon Polly** | Public announcement synthesis (Kajal/neural, hi-IN) |
| **Amazon SNS** | Email notifications to parent and security on match confirmation |
| **Amazon SES** | Transactional parent email |
| **Amazon Cognito** | Coordinator sign-in (JWT, Cognito User Pool) |

### Maps

Mappls (MapmyIndia) Web Maps SDK v3 — 3D vector tiles, India-first detail. Replaces OpenStreetMap/Leaflet. API key in `VITE_MAPPLS_KEY`.

### LLM

Portfolio extraction and description scoring run through a custom OpenAI-compatible endpoint (`LLM_BASE_URL` in `backend/.env`) backed by **Qwen2.5-7B** via llama.cpp. Bedrock is configured as the primary in `config/detection.json` and takes over automatically when model access is granted.

---

## End-to-end flow

```
Parent scans QR → /report
  ↓ types or speaks description (EN/HI)
  ↓ Transcribe converts voice to text
  ↓ LLM extracts structured child portfolio
  ↓ uploads reference photo (proxied through backend → S3)
  ↓ case created in DynamoDB

Coordinator sees case at /console
  ↓ reviews portfolio + photo
  ↓ drones dispatched to last-seen zone (simulated fleet)

Python worker processes drone footage
  ↓ OpenCV: extract frames, detect + track persons
  ↓ ArcFace (recognition-api): face similarity vs reference photo
  ↓ LLM vision: description score vs candidate crop
  ↓ writes Sighting + Match Alert to DynamoDB

Coordinator reviews match alert
  ↓ annotated frame, face score, description score, reasoning
  ↓ Confirm → SNS email to parent + security
            → Polly generates Hindi public announcement
            → S3 cleanup scheduled (24 h retention, ADR 0002)
```

---

## Running locally

### Prerequisites

- Node.js 22+, Python 3.11+, npm
- AWS CLI v2 with credentials that have DynamoDB, S3, Rekognition, Bedrock, Polly, SNS, SES, Transcribe, Cognito access
- `backend/.env` with `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `LLM_BASE_URL`, `LLM_MODEL_ID`
- `frontend/.env.local` with `VITE_API_BASE_URL`, `VITE_COGNITO_USER_POOL_ID`, `VITE_COGNITO_CLIENT_ID`, `VITE_MAPPLS_KEY`

### Backend (terminal 1)

```powershell
cd backend
npm install
npm run dev        # http://localhost:3001/api/health
```

The backend loads credentials from `backend/.env` automatically via `src/loadEnv.ts`.

### Frontend (terminal 2)

```powershell
cd frontend
npm install
npx vite           # http://localhost:5173
```

| URL | Access |
|-----|--------|
| `http://localhost:5173/report` | Parent / QR-code — public intake form |
| `http://localhost:5173/console` | Coordinator — requires Cognito sign-in |

Sign in to `/console` with the credentials in `.secrets/coordinator-password.txt`.

### Local voice transcription (optional)

Voice input uses a local Whisper sidecar by default:

```powershell
.\scripts\start-transcriber.ps1    # first run downloads ~1.1 GB of Whisper models
```

Listens on `127.0.0.1:8765`. Without it, voice input returns 503 and the parent types instead. To use Amazon Transcribe, set `transcription.provider` to `"amazon-transcribe"` in `config/detection.json`.

### Python worker (terminal 3, needs footage)

Place your demo video at the path set in `config/detection.json → video.path`, then:

```powershell
cd worker
pip install -r requirements.txt
python -m safehaven_worker
```

### Self-hosted face recognition API (optional, replaces Rekognition)

```bash
cd recognition-api
docker build -t safehaven-recognition .
docker run -p 8000:8000 safehaven-recognition
```

Set `RECOGNITION_API_URL=http://localhost:8000` in `backend/.env`. The worker's `face.py` uses it automatically; falls back to Rekognition when unset.

---

## Deploying to EC2

One EC2 instance, two URLs:

| URL | Who uses it |
|-----|-------------|
| `http://<IP>/report` | Parents (QR codes point here) — `/report` only, everything else returns 403 |
| `http://<IP>:8080/console` | Coordinators / authority — full app |

### Deploy via AWS Console (recommended — Soham IAM user lacks EC2 permissions)

1. Generate the filled userdata script:

```powershell
$e = @{}
Get-Content backend\.env | Where-Object { $_ -match '=' } | ForEach-Object { $k,$v = $_ -split '=',2; $e[$k.Trim()]=$v.Trim() }
(Get-Content deploy\ec2-userdata.sh -Raw) `
  -replace '__AWS_ACCESS_KEY_ID__',     $e['AWS_ACCESS_KEY_ID'] `
  -replace '__AWS_SECRET_ACCESS_KEY__', $e['AWS_SECRET_ACCESS_KEY'] `
  -replace '__LLM_BASE_URL__',          $e['LLM_BASE_URL'] `
  -replace '__LLM_MODEL_ID__',          $e['LLM_MODEL_ID'] |
  Set-Content deploy\ec2-userdata-filled.sh
```

2. Launch EC2 in the AWS Console:
   - **AMI**: Amazon Linux 2023 (x86_64)
   - **Instance type**: `t3.medium`
   - **Security group inbound**: ports 22, 80, 8080
   - **User data**: paste contents of `deploy/ec2-userdata-filled.sh`

3. Deployment completes in 8–12 minutes. Watch progress:
   ```bash
   ssh -i key.pem ec2-user@<IP> 'tail -f /var/log/safehaven-deploy.log'
   ```

For full details see `deploy/EC2-DEPLOY.md`.

### Deploy via script (needs an AWS profile with EC2 permissions)

```powershell
powershell -File deploy\launch-ec2.ps1 -AwsProfile <admin-profile>
```

---

## Generating QR codes

```powershell
# Zone-specific QR codes (requires PUBLIC_REPORT_URL set)
PUBLIC_REPORT_URL=http://<IP>/report node scripts/make-zone-qr.mjs
```

Or point any QR generator at `http://<IP>/report`.

---

## Tests

```powershell
# Backend unit tests (no AWS)
cd backend && npm run test:unit

# Backend integration tests (real DynamoDB + Cognito)
cd backend && npm test

# Frontend type-check + build
cd frontend && npx tsc -b --noEmit && npx vite build

# Python worker unit tests
cd worker && python -m pytest tests/
```

---

## Repository layout

```
backend/
  src/
    controllers/    photoController, caseController ...
    routes/         parentIntakeRoutes, caseRoutes, droneRoutes ...
    services/       caseService, alertService, auditService,
                    portfolioService (LLM), photoService (S3),
                    fleetSimulator, transcriptionProvider ...
    utils/          config, auth, validation, presign, imageType ...
  src/loadEnv.ts    loads backend/.env before AWS SDK clients init

frontend/
  src/
    features/
      report/       ReportPage, VoiceRecorder, LastSeenMap (Mappls)
      console/      ConsolePage, FleetMapPanel, MatchAlertsPanel,
                    AlertLocationMap, VolunteerPanel ...
    lib/            api.ts, auth.ts, env.ts, mapplsLoader.ts

worker/
  safehaven_worker/
    main.py         entry point
    pipeline.py     per-frame orchestration
    detector.py     YOLO ONNX person detection
    face.py         ArcFace + Rekognition face matching
    scorer.py       LLM description scoring
    tracker.py      IoU-based person tracker
    store.py        DynamoDB writes (Sightings, Match Alerts)
    location.py     GPS estimation from drone position + frame geometry

recognition-api/
  app/main.py       FastAPI: /enroll, /match, /match-images, /health
  Dockerfile        bakes buffalo_sc ArcFace model at build time

config/
  aws.json          region, bucket, table names, Cognito, IAM arns
  detection.json    model weights, thresholds, LLM provider config
  simulation.json   drone fleet, waypoints, tick rate
  zones.json        venue zones with polygons

deploy/
  ec2-userdata.sh   single-instance deploy script (placeholders)
  launch-ec2.ps1    PowerShell launcher (needs EC2 IAM permissions)
  EC2-DEPLOY.md     step-by-step deploy guide
  Dockerfile        backend container for Fargate
  entrypoint.sh     starts API + Python worker with backoff restart
```

---

## Known limitations

| Item | Status |
|------|--------|
| Bedrock model access | `Operation not allowed` on this account — using custom LLM endpoint (`LLM_BASE_URL`) instead. One config line to switch back. |
| Amazon Transcribe | Subscription not active on this account — using local Whisper (`transcriber/`) by default. |
| Drone simulation | In-process simulation only — no real drones. GPS coordinates, altitude, and patrol routes are all simulated. |
| Qwen2.5-7B LLM | ~60–90 s per portfolio extraction on CPU (no GPU). Bedrock Nova 2 Lite would be ~2 s. |
| S3 CORS | Soham IAM user lacks `s3:PutBucketCORS` — photos are proxied through the backend instead of direct browser upload. |

---

## Writeup

See `WRITEUP.md` for the judges' narrative, architecture decisions, and ADRs.

---

*Milap — bringing families together.*
