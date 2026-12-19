# Architecture (matches the code)

Checked against: `backend/src/services/*`, `worker/safehaven_worker/*`, `deploy/*`, `config/aws.json`. Terms follow `GLOSSARY.md`.

Only the **Drone**'s GPS position and altitude are simulated (`backend/src/services/gpsProvider.ts`). The video is a real pre-recorded file. Every AWS call below is a real call.

## Diagram (Mermaid)

```mermaid
flowchart TB
  subgraph Phones["Parent (phone)"]
    P["/report?zone=..  (QR code)"]
  end
  subgraph Staff["Central Coordinator (browser)"]
    C["/console  Cases, Drone map, Match Alerts"]
  end

  subgraph Amplify["AWS Amplify Hosting"]
    FE["React + Vite + Tailwind + Leaflet"]
  end
  P --> FE
  C --> FE

  subgraph Fargate["ECS Fargate (Express Mode), one container, one task"]
    API["Express API (TypeScript)"]
    SIM["Drone simulator, 1 Hz, in-process"]
    WK["Python worker: OpenCV loop over real footage"]
    API --- SIM
  end
  FE -- "HTTPS" --> API
  COG["Amazon Cognito (coordinator sign-in, JWT)"] -. "login / token check" .-> FE
  COG -. "verifies tokens" .-> API

  subgraph Data["Data (KMS-encrypted, 24 h expiry)"]
    S3[("S3 bucket: photos, frames, crops, annotated frames, audio uploads")]
    DDB[("DynamoDB: cases, drones, sightings, match-alerts, audit-log")]
    KMS["AWS KMS key alias/safehaven"]
  end
  KMS -. "default encryption" .-> S3

  API -- "Case, Portfolio, decisions, tombstone, audit" --> DDB
  SIM -- "Drone state and track" --> DDB
  API -- "presigned PUT/GET (short-lived)" --> S3

  subgraph Intake["Intake"]
    TR["Amazon Transcribe (language identification hi-IN / en-IN)"]
    BR1["Amazon Bedrock Nova 2 Lite: text to Portfolio"]
  end
  API --> TR
  TR -- "audio from / transcript to" --> S3
  API --> BR1

  subgraph Analysis["Frame analysis (only while a Case is open)"]
    RK1["Rekognition DetectLabels: Person boxes"]
    RK2["Rekognition DetectFaces: face quality gate"]
    RK3["Rekognition IndexFaces + SearchFacesByImage: per-Case collection"]
    BR2["Bedrock Nova 2 Lite: description score + reasoning"]
  end
  WK -- "open Cases (scan)" --> DDB
  WK -- "frames, crops, annotated frame" --> S3
  WK --> RK1 --> RK2 --> RK3
  WK --> BR2
  WK -- "Sightings, Match Alerts (Match Score = weights x signals)" --> DDB
  WK -. "Drone position at frame time (location estimate)" .-> DDB

  subgraph Confirm["Confirmation"]
    SNS["Amazon SNS topic safehaven-alerts: security email"]
    SES["Amazon SES: Parent email"]
    BR3["Bedrock Nova 2 Lite: Hindi announcement text"]
    PL["Amazon Polly (Kajal, hi-IN): announcement audio"]
    DEL["Deletion: S3 prefix, Rekognition collection, Sightings, Match Alerts, Case becomes tombstone"]
  end
  API --> SNS
  API --> SES
  API --> BR3 --> PL
  API --> DEL

  CW["CloudWatch Logs /ecs/safehaven-backend"] -.- Fargate
  IAM["IAM task role safehaven-app-task (no keys in the image)"] -.- Fargate
```

## Diagram (ASCII, for slides)

```
 Parent phone ──QR──> Amplify (React) ──HTTPS──> Express API ─────────┬─> DynamoDB  (cases, drones, sightings,
 Coordinator ─Cognito─>   /console                  │  ▲              │              match-alerts, audit-log)
                                                    │  │              ├─> S3 + KMS  (photos, frames, crops, 24 h expiry)
 Voice (Hindi/English) ─> S3 ─> Transcribe          │  │              ├─> Bedrock   Nova 2 Lite: Portfolio, announcement text
                                                    │  │ same         ├─> SNS       security email
                              Drone simulator (1 Hz)│  │ container    ├─> SES       Parent email
                              (simulated GPS only)  │  │              └─> Polly     Kajal, Hindi announcement
                                                    ▼  │
              real footage ──> Python worker ──> Rekognition DetectLabels (people)
              (looped file)     (OpenCV)         Rekognition DetectFaces + SearchFacesByImage (face signal)
                                   │             Bedrock Nova 2 Lite (description score + reasoning)
                                   └─ Match Score (config weights) ─> Match Alert ─> Coordinator ─> Confirm
                                                                                      │
                          Drone returns to patrol <─────────────────────────────────┘ ──> data deleted
 ECS Fargate (Express Mode) runs API + simulator + worker in one container. Logs: CloudWatch. Access: IAM task role.
```

## Flow, step by step

1. **Parent** scans a zone QR (`scripts/make-zone-qr.mjs`) and opens `/report?zone=<id>` on Amplify. They speak or type. Speech goes to S3 with a presigned URL and `POST /api/transcriptions/:id/start` starts an Amazon Transcribe batch job with language identification (Hindi or English). The transcript is returned for review.
2. `POST /api/cases` sends the text to **Bedrock** (Nova 2 Lite, temperature 0) to extract the **Portfolio**. The Parent reviews and edits it first (`/api/cases/extract`). Photos upload straight to **S3** with presigned URLs and are checked by magic bytes.
3. The **Case** is stored in **DynamoDB**. The case event makes the fleet simulator **Dispatch** the nearest free **Drone** to the last-seen point (simulated GPS, state `dispatched`, then orbit).
4. The **worker** sees an open Case (DynamoDB scan every 3 s) and starts analysing frames of the looped footage at `analysisFps`. Per frame: JPEG to **S3**, **Rekognition DetectLabels** (Person boxes), IoU tracker (a **Sighting**). Per **Candidate** and Case: crop to S3, **Bedrock** description score with per-attribute reasoning, and, when the Case has reference photos, **DetectFaces** (quality gate) then **SearchFacesByImage** against the Case's collection (built with **IndexFaces**).
5. The match decision blends the signals with the weights in `config/detection.json` (ADR 0003). A **Match Alert** needs `requiredPasses` of the last `size` frames of one Sighting (default 3 of 5) at or above `matchThreshold`. The worker writes the alert, an annotated frame in S3, and a location estimate (flat ground, Drone altitude, camera pitch and field of view, with an error radius).
6. The **Central Coordinator** (Cognito sign-in) sees the ranked alert on `/console`, polling the API, and confirms or dismisses it. A human always decides.
7. **Confirmation**: SNS publishes the security email, SES sends the Parent email, Bedrock writes the Hindi announcement and Polly (voice Kajal) speaks it (returned as base64 audio, played in the browser, never stored), the **Drone** returns to patrol, and the deletion service removes S3 objects, the Rekognition collection, Sightings and Match Alerts. The Case becomes a tombstone. The audit log keeps ids, actions and statuses only.
8. Backstops: an S3 lifecycle rule expires every object after 24 hours, DynamoDB TTL expires rows, and a timeout service closes Cases after `caseTimeoutMinutes`.

## Services that appear in the code

| Service | Evidence in the repo |
| --- | --- |
| S3 | `awsClients.ts`, `photoService.ts`, `presign.ts`, worker `storage.py` |
| KMS | bucket default encryption with `alias/safehaven` (`config/aws.json`, `scripts/verify-aws.ps1`) |
| Rekognition | worker `detector.py` (DetectLabels), `face.py` (DetectFaces, IndexFaces, SearchFacesByImage, CreateCollection, ListFaces), backend `deletionService.ts` (DeleteCollection) |
| Bedrock (Nova 2 Lite) | backend `portfolioService.ts`, `announcementService.ts`; worker `scorer.py` |
| SNS | `notifiers.ts` (Publish) |
| SES | `notifiers.ts` (SendEmail, SESv2) |
| Polly | `announcementService.ts` (SynthesizeSpeech, Kajal, neural, hi-IN) |
| Transcribe | `transcriptionProvider.ts` (StartTranscriptionJob with language identification) |
| Cognito | `utils/auth.ts` (JWT verification), `scripts/setup-cognito.ps1`, frontend sign-in |
| DynamoDB | all `services/*`, worker `store.py`, `cases.py` |
| Amplify Hosting | `deploy/create-amplify-app.ps1` |
| ECS Fargate (Express Mode), ECR | `deploy/create-fargate-service.ps1`, `deploy/create-ecr-and-push.ps1` |
| CloudWatch Logs | log group `/ecs/safehaven-backend`, 7-day retention (`create-fargate-service.ps1`) |
| IAM | task role `safehaven-app-task`, policy `safehaven-app-policy`, dev user `safehaven-app-dev` |

Not in the code or deploy scripts today: a Budgets alert (it is a manual step, see `PREFLIGHT.md`).
