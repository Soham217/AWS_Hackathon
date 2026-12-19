# SafeHaven Aerial

Drone-based lost child detection for crowded winter events. See `.scratch/safehaven-aerial/spec.md`, `GLOSSARY.md` and `docs/adr/`.

```
backend/    Express API (TypeScript, CommonJS). See backend/README.md.
frontend/   React + Vite + Tailwind. /report (Parent), /console (Central Coordinator).
volunteer-app/  Expo (React Native) responder app: receives a confirmed match, walks the response, reports found/reunited.
worker/     Python video worker (OpenCV, boto3). See worker/README.md.
config/     aws.json, detection.json (see config/README.md).
scripts/    verify-aws.ps1, check-footage.ps1 (footage check, real Rekognition), setup-cognito.ps1, make-zone-qr.mjs (zone QR PNGs, needs PUBLIC_REPORT_URL), smoke-test-deployed.ps1.
deploy/     Dockerfile and scripts for Amplify + Fargate.
footage/    Demo clip goes here (gitignored, copied into the image). See footage/README.md.
demo/       Demo acceptance suite, video script, architecture diagram, pre-flight checklist. See demo/README.md.
WRITEUP.md  Judges' writeup.
```

Deploying to AWS (Amplify + Fargate): see deploy/README.md.

## Prerequisites

- Node.js 20+ and the AWS CLI.
- The `safehaven` AWS CLI profile (least-privilege dev user from ticket 01). Never put keys in the repo.
- Cognito set up once with the default (admin) profile: `powershell -File scripts\setup-cognito.ps1`. It is idempotent, writes the pool and client ids into `config\aws.json`, and stores the coordinator's password only in `.secrets\coordinator-password.txt` (gitignored).

## Run locally (Windows PowerShell)

Backend (terminal 1):

```powershell
cd backend
npm install
$env:AWS_PROFILE = 'safehaven'
npm run dev            # http://localhost:3001/api/health
```

Frontend (terminal 2):

```powershell
cd frontend
npm install
Copy-Item .env.example .env.local   # API URL and Cognito ids (non-secret)
npm run dev            # http://localhost:5173/report and /console
```

Sign in to `/console` with the user in `.secrets\coordinator-password.txt`.

## Tests

```powershell
cd backend
$env:AWS_PROFILE = 'safehaven'
npm run test:unit      # pure functions, no AWS
npm test               # unit + API tests against real DynamoDB, Cognito and the configured model provider
npm run typecheck; npm run lint; npm run build
cd ..\frontend; npm run lint; npm run build
```

API tests start the real app on a random port. They create uniquely identified Cases and delete them afterwards. Nothing is mocked.

## Toolchain note

This machine's Windows Application Control blocks native Node add-ons (`.node` files) from rollup, rolldown and similar. So the frontend uses Vite 6 and both packages override `rollup` with `@rollup/wasm-node`, the backend uses Vitest 3, and Tailwind 3 (pure JS) is used instead of Tailwind 4.

## Status

- Working against real AWS: DynamoDB (Cases), Cognito (Central Coordinator sign-in, JWT checks).
- **Amazon Bedrock is blocked on AWS access**: Bedrock invoke (Nova 2 Lite, `us.amazon.nova-2-lite-v1:0`) returns `ValidationException: Operation not allowed` because of an account-level hold. The model now runs behind a provider adapter (ADR 0004) with an NVIDIA-hosted model as the interim provider (`llm.provider` in `config/detection.json`; key in `NVIDIA_API_KEY` or the gitignored `.secrets/nvidia.env`). Portfolio extraction and the Hindi announcement work through it. NVIDIA's image path was down (`503 content safety screening is temporarily unavailable`) when this was written, so the description score on images could not be run. Switching to Bedrock is one config line; it is a privacy trade-off to send crops to a third party, see `WRITEUP.md`.
- **Blocked on AWS access**: Amazon Transcribe (subscription not active). Voice intake is ticket 12; typed descriptions are the channel until then, and the transcription provider returns a "not configured" error.
- Ticket 06 (worker, written and tested against real Rekognition, S3 and DynamoDB): video loop and sampler, person detection and tracking, Sighting and Match Alert writers, GET /api/alerts, console Match Alerts panel. **Blocked on the model provider**: the description score needs an image answer (Bedrock hold, and the NVIDIA image outage above), so no Match Alert can be raised yet. **Blocked on footage**: set `video.path` in config/detection.json (check the clip first with `scripts\check-footage.ps1`) to run the worker.
- Volunteer response (`volunteer-app/`, Expo): a Confirmation dispatches the child's snapshot to on-duty responders; accept, en route, on scene, searching, found with GPS, reunification and handover, all persisted in `safehaven-volunteers` and shown on the console's Volunteer Response board. Demo missions can be seeded from the console while the model providers are blocked. Tested against real DynamoDB/S3 (`backend/test/volunteers*.test.ts`) and in the browser build.

## Local voice transcription (optional)

Voice descriptions are transcribed by a local Whisper service by default (`config/detection.json` `transcription.provider = "local-whisper"`). Start it in a second PowerShell window before the backend:

```powershell
.\scripts\start-transcriber.ps1        # first run: creates transcriber/.venv, installs, downloads ~1.1 GB of models
```

It listens on `127.0.0.1:8765` only. Without it the Parent page still works: voice input answers 503 and the Parent types the description. To use Amazon Transcribe instead, set `transcription.provider` to `amazon-transcribe`. Details: `transcriber/README.md`.
