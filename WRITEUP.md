# SafeHaven Aerial

Drone-based lost child detection for crowded winter events. Built for the WeMakeDevs x AWS Winter Hacks (theme: winter and the festive season).

> **Status of this document.** Sections marked **[TEAM]** must be completed by the team. Claims about what was run are limited to what was run; see "Verification status".

## The problem

At a crowded winter fair, Christmas market or festival, a child goes missing. The **Parent** is stressed and has no fast way to search a large venue. Event staff can look on foot or watch fixed cameras, which cover little of the ground and need a person to scan the footage by hand.

## Who it is for and why now

- **Parents** at winter fairs, Christmas markets and festival grounds, where crowds are densest in the festive season. They scan a QR code placed in a **Patrol Zone**, describe the child by voice (Hindi or English) or by typing, optionally add a photo, and leave their email.
- **The Central Coordinator** (event control room), who gets ranked, verifiable sightings of the child instead of scanning footage, and decides.
- **Event security**, who get an email when a child is confirmed found.

The example venue data is a winter fair ground in Jaipur (`config/zones.json`, `config/simulation.json`, marked as example data).

## What it does, end to end

```
 Parent phone ──QR──> report page (Amplify) ──> API (Fargate) ──> Case + Portfolio (DynamoDB, model provider)
                                                    │
                                    Drone dispatched toward the last-seen point (simulated GPS)
                                                    │
 real drone footage (looped file) ──> worker: people (Rekognition) ──> face signal (Rekognition)
                                                    │                 description signal (model provider)
                                          Match Score = configured weights x signals
                                                    │
                          Match Alert: ranked, annotated frame, both signals, reasoning, estimated location
                                                    │
                       Central Coordinator confirms (a person always decides) or dismisses
                                                    │
              volunteer mission (Expo app) ── accept ── en route ── found ── reunification ── handover
                                                    │
        email to security (SNS) and Parent (SES) ── Hindi announcement (model provider + Polly) ── Drone returns ── data deleted
```

1. The Parent's description becomes a structured **Portfolio** (clothing, colours, backpack, height, age, other details). The Parent can correct it before sending.
2. While any **Case** is open, the worker samples frames of the footage (default 1 per second), finds people with Rekognition, follows each person across frames as a **Sighting**, and scores each **Candidate** against the Portfolio. No frames are analysed when no Case is open.
3. The **Match Score** blends a face similarity (Rekognition, only when there is a reference photo and a usable face) with a description score (a vision-language model through the provider adapter: NVIDIA-hosted now, Amazon Bedrock Nova 2 Lite later, with per-attribute reasoning). Without a photo or a usable face, the description score alone decides (ADR 0003).
4. A **Match Alert** is raised only when 3 of the last 5 frames of one Sighting pass the threshold, so one bad frame does not raise an alarm.
5. The **Central Coordinator** sees alerts ranked by Match Score, with the boxed frame, face similarity and description score shown separately, the reasoning, and an estimated location with an error radius on a map.
6. **Confirmation** sends the emails, plays a Hindi announcement in the coordinator's browser, returns the **Drone** to patrol and deletes the Case's data. **Dismissal** keeps the Case open and the same Sighting does not re-alert immediately.
7. Confirmation also dispatches a **volunteer mission** to the ground team's Expo app (`volunteer-app/`): the child's Portfolio, the match evidence, the estimated location and a copy of the annotated frame. The first responder to accept leads it through en route, on scene, searching, **child found** (with GPS and a note), the reunification point and the **handover**. The Central Coordinator's console shows the whole response board.

## What is real and what is simulated

| Part | Status |
| --- | --- |
| **Drone GPS position and altitude** | **Simulated.** One Drone flies waypoint loops, is dispatched, orbits and returns (`gpsProvider.ts`). It sits behind a replaceable provider interface; a device provider is not built. |
| Video | **Real**, a pre-recorded drone file played in a loop. **[TEAM: describe the footage: who filmed it, where, when.]** |
| Frame sampling, person detection, tracking, face and description scoring, alerts | Real. |
| Parent intake, Portfolio extraction, photo upload | Real. |
| Voice transcription | Real Amazon Transcribe code (language identification). **[TEAM: state whether it was working when you recorded.]** |
| Emails, announcement, deletion, audit log | Real. |
| Volunteer responder app | Real Expo app + API (`volunteer-app/`, `safehaven-volunteers`). Dispatch reaches it by 5 s polling; the local notification fires while the app is open (no push service). |
| Location estimate | Computed from the simulated Drone position and altitude, so it is only as real as that input. |

Nothing is mocked, stubbed or replaced by canned output. Where an AWS service refuses access, the product shows the real error.

## AWS services used and where

| Service | Why | Where it appears |
| --- | --- | --- |
| **Amazon S3** | Stores photos, frames, crops, annotated frames and voice uploads in a private bucket, reached through short-lived presigned links | Parent photo upload, worker frame store, Match Alert frame, the email link |
| **AWS KMS** | Encrypts every object in the bucket (default encryption, key alias `alias/safehaven`) | All stored objects |
| **Amazon Rekognition** `DetectLabels` | Finds Person boxes in each sampled frame | Worker, every analysed frame |
| **Amazon Rekognition** `DetectFaces` | Checks face size, sharpness, brightness and pose before using a face | Worker, per Candidate, when the Case has a photo |
| **Amazon Rekognition** `IndexFaces`, `SearchFacesByImage` | Builds a per-Case face collection from the reference photos and finds the best face similarity for a Candidate | Worker, face signal |
| **Amazon Bedrock** (Nova 2 Lite) | The target model provider for three jobs: turn the Parent's words into the Portfolio, score how well a Candidate crop fits it (with reasons), write the Hindi announcement text. **Bedrock invoke is blocked on our account, so the build runs on an NVIDIA-hosted model behind a provider adapter (ADR 0004); switching back is one config line, llm.provider.** | Case creation, every scored Candidate, Confirmation |
| **Amazon SNS** | Publishes the security email to the topic `safehaven-alerts` | Confirmation |
| **Amazon SES** | Emails the Parent (SNS cannot email an address that has not confirmed a subscription) | Confirmation |
| **Amazon Polly** (voice Kajal, Hindi, neural) | Speaks the announcement | Confirmation, played in the console |
| **Amazon Transcribe** (language identification, Hindi or English) | Turns the Parent's spoken description into text | Report page, "Speak" |
| **Amazon Cognito** | Central Coordinator sign-in and token verification; the Parent flow is anonymous | `/console`, every coordinator API call |
| **Amazon DynamoDB** | Cases, Drones, Sightings, Match Alerts, audit log (with TTL expiry) | Everywhere |
| **AWS Amplify Hosting** | Hosts the React frontend (Parent page and console) | Both pages |
| **Amazon ECS on Fargate (Express Mode)**, **Amazon ECR** | Runs the API, the Drone simulator and the Python worker in one container with an HTTPS endpoint | The backend |
| **Amazon CloudWatch Logs** | Container logs, 7-day retention | Backend and worker logs |
| **AWS IAM** | Task role `safehaven-app-task` with a least-privilege policy; no keys in the image | Backend and worker |

Not listed because it is not in the code or deploy scripts: AWS Budgets. A 20 USD budget alert is a manual step in `demo/PREFLIGHT.md`. **[TEAM: add it here once created.]**

The deployed stack uses the AWS service names above as built by `deploy/`. **[TEAM: confirm the deployed URLs and that the stack was deployed.]** At the time this was written nothing had been deployed.

## Privacy and trust

- **Retention.** Stored objects expire after 24 hours (an S3 lifecycle rule) and database rows expire by TTL. Everything about a **Case** is also deleted when the match is confirmed, when a coordinator closes the Case, or when it times out (default 30 minutes). After deletion only a tombstone remains: Case id, status, a timestamp and an expiry. No personal field is kept.
- **The retained-frames trade-off (ADR 0002).** To keep the analysis fully reviewable we store every frame and video chunk the worker analyses, not only frames that produced a Match Alert. **This includes the faces of bystanders, kept for up to 24 hours.** We chose this on purpose and we disclose it here rather than claim minimal retention. A more privacy-protective design (keep only matching frames) was considered and rejected for this build.
- **Links.** Every link in an alert or email is a presigned S3 link capped at the configured lifetime (default 15 minutes, never more than 24 hours). Links are minted in one place and never logged. The confirmed frame is the one object that outlives Confirmation, for the email link, and it expires within about a day.
- **Audit log.** Records who viewed or acted on which Case: ids, action names, statuses, timestamps and error codes. A sanitiser drops keys that could hold personal data (email, text, photo, description, names), and a test checks the rule. The log is not deleted with the Case; its rows expire within 24 hours.
- **Third-party model provider (interim).** Amazon Bedrock invoke is blocked on our AWS account, so for now the vision and language model is hosted by **NVIDIA** (integrate.api.nvidia.com), not in our own AWS account. **This is a privacy trade-off.** Two kinds of data leave AWS for NVIDIA's cloud on every model call: the **Portfolio text** (clothing, colours, age, hair, as extracted from the Parent's description) and, for each scored Candidate, a **cropped image of a person seen in the footage, which can be a bystander, including a child**. The Parent's email, photo keys and reference photos are never sent, and nothing is sent unless a Case is open. We have not reviewed NVIDIA's retention or training terms for this API and make no claim about them. With Amazon Bedrock the same data would stay inside this AWS account. The adapter makes the switch back a one-line change (llm.provider in config/detection.json). The hackathon's AWS requirement is still met by S3, KMS, Rekognition, SNS, SES, Polly, Transcribe, Cognito, DynamoDB, Amplify, ECS/Fargate, ECR, CloudWatch and IAM. See [docs/adr/0004-model-provider-adapter-nvidia-interim.md](docs/adr/0004-model-provider-adapter-nvidia-interim.md). **Do not run this against real families on the NVIDIA provider.**
- **Access.** Buckets are private. Only a signed-in Central Coordinator can read Cases, alerts, photos and the audit log. A Parent gets a one-time upload token for their own Case, and only its hash is stored.
- **Notice, not consent.** The report page shows one short notice that details and photos are used only to find the child and are deleted within 24 hours or when the child is found. There is no consent checkbox. That was a product decision.
- **No compliance claim.** India's Digital Personal Data Protection Act, 2023 contains rules on children's personal data. **We have not verified how they apply to this project, and we make no claim of legal compliance.** Anyone running this at a real event would need legal advice first.

## Accuracy limits

- **Rekognition is less reliable on children** than on adults. The face signal is a hint, never a verdict.
- **Faces must be large enough.** The face signal needs a face of about 40 pixels or more (`faceQuality.minFacePixels`), sharp, bright, and not turned far away. Below that the face is dropped and the description alone decides. Footage shot too high or too far away gives few usable faces.
- **The description signal is a language model's reading of a crop.** It can be wrong about colours in poor light or when the person is partly hidden. It runs at temperature 0 for repeatable output, but it is not calibrated.
- **A human must confirm every alert.** The console says so. Nothing is announced or emailed until the Central Coordinator confirms.
- **Everything is tunable** from `config/detection.json` (below), and the match decision is a pure function that is unit-tested. We have not measured precision or recall on a labelled data set. **[TEAM: add results from the demo footage only if you ran them.]**

## Known limitations

- **One simulated Drone**, one looped video feed. No real fleet, live camera, real GPS or flight control. More Drones are supported by the dispatch logic but untested at scale.
- **Location is an estimate.** It assumes flat ground and a known camera pitch and field of view, uses the simulated GPS and altitude, and carries an error radius from assumed GPS, heading and altitude errors.
- **Email only.** No SMS, WhatsApp or push. Indian SMS sender registration could not be completed in time.
- **Hindi and English only.** The announcement is Hindi. The console is English.
- **Voice latency.** Transcription is a batch job, so there is a wait of several seconds after recording. Typing always works.
- **The Parent is emailed through SES**, because SNS cannot reach an address that has not confirmed a subscription. SES starts in sandbox mode, where the sender and every recipient must be verified before mail is delivered.
- **The announcement plays in the coordinator's browser**, not on a loudspeaker.
- **Frames from other people are retained for up to 24 hours** (see above).
- **A frame being analysed at the moment a Case is deleted can still write one row or object afterwards.** It expires through TTL and the lifecycle rule.
- **One running task.** The simulator keeps Drone state in memory, so a rolling redeploy resets it.

## How to run

- Local run, tests and structure: [`README.md`](README.md), [`backend/README.md`](backend/README.md), [`worker/README.md`](worker/README.md).
- Deploy to Amplify and Fargate: [`deploy/README.md`](deploy/README.md).
- The demo acceptance suite, footage guide and checklists: [`demo/README.md`](demo/README.md), [`demo/PREFLIGHT.md`](demo/PREFLIGHT.md).
- Footage check: `powershell -File scripts\check-footage.ps1 -Path footage\demo.mp4`, then set `video.path` in `config/detection.json`.
- Demo video script: [`demo/DEMO-SCRIPT.md`](demo/DEMO-SCRIPT.md). Architecture diagram: [`demo/architecture.md`](demo/architecture.md).

## Configuration

`config/detection.json` (see [`config/README.md`](config/README.md) for every key) and `config/simulation.json`. Changing a value needs a restart, not a code change.

| Key | Default | Effect |
| --- | --- | --- |
| `weights.face`, `weights.description` | 0.6, 0.4 | Blend of the two signals in the Match Score (must sum to 1) |
| `matchThreshold` | 70 | Match Score a frame needs to count as a pass |
| `minFaceSimilarity` | 80 | Face similarity below which the face signal is dropped |
| `window.size`, `window.requiredPasses` | 5, 3 | Passing frames needed among the last N of one Sighting |
| `faceQuality.minFacePixels` | 40 | Smallest face used |
| `faceQuality.minSharpness`, `minBrightness`, `maxPoseYaw`, `minConfidence` | 40, 30, 45, 90 | Other face-quality limits |
| `analysisFps` | 1 | Analysed frames per second while a Case is open |
| `caseTimeoutMinutes` | 30 | A Case closes and its data is deleted after this |
| `worker.maxRekognitionCallsPerMinute`, `maxModelCallsPerMinute` (alias `maxBedrockCallsPerMinute`), `maxFaceCallsPerMinute` | 90, 60, 120 | Hard cost caps |
| `llm.provider`, `llm.nvidia.*`, `llm.bedrock.*`, `llm.temperature` | `nvidia`, see file, 0 | Model provider and model for Portfolio, description score and announcement (deprecated aliases `bedrock.modelId`, `bedrock.temperature` still read) |
| `presignedUrlSeconds` | 900 | Lifetime of presigned links |
| `audit.retentionHours` | 24 | Audit log lifetime (24 maximum) |
| `video.path` | empty | The pre-recorded footage the worker loops |
| `securityEmail` | empty | Display only; the security email goes to the SNS topic's confirmed subscriptions |
| `notifications.sesSenderEmail` | empty | Verified SES sender for the Parent email |
| `simulation.json`: speed, orbit radius, `dispatchK`, camera pitch and field of view | see file | The Drone scenario |

## Verification status

Fill this in from what you actually ran. Do not tick what you did not run.

- Automated tests exist for the pure match decision, the Drone simulator, the location projection, and the API against real AWS services (`backend/test`, `worker/tests`).
- The volunteer API is tested against real DynamoDB and S3 (`backend/test/volunteers*.test.ts`, `backend/test/unit/confirmationVolunteer.test.ts`); the Expo app typechecks and exports web, Android and iOS bundles (`volunteer-app/`).
- The demo acceptance suite (`demo/run-demo.ts`) runs the matching, non-matching and description-only Cases on the same footage, then confirms an alert. **[TEAM: paste the PASS/FAIL table from your final run, or state which items were blocked.]**
- **[TEAM: Was the stack deployed and the suite run against the deployed URL? State yes or no.]**

## Built during the event

**[TEAM: complete this section in your own words. State what was built during the event window (17 December 8 AM IST to 20 December), by whom, and which libraries, services, datasets and footage were pre-existing or from third parties, with their licences. Do not leave a claim here that you cannot support.]**

## Licence and third-party material

**[TEAM: licence of the repository, licence and source of the footage and map tiles (the map uses OpenStreetMap tiles; keep their attribution).]**
