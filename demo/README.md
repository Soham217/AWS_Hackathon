# Demo acceptance suite and footage guide (ticket 13)

This folder holds the end-to-end check that the demo is real, plus the video script and pre-flight list.

| File | Purpose |
| --- | --- |
| `run-demo.ts` | The acceptance suite. Drives the real API, worker and AWS services. Prints a PASS / FAIL / BLOCKED table. |
| `lib/classify.ts`, `lib/report.ts` | Error classification (`BLOCKED(access)` vs `FAIL`) and the table. Unit tests: `backend/test/unit/demoClassify.test.ts`. |
| `DEMO-SCRIPT.md` | Shot list for the video of 3:00 or less. |
| `architecture.md` | Architecture diagram that matches the code. |
| `PREFLIGHT.md` | Tick-box list of everything to do before recording and submitting. |

**Status when this was written:** nothing in `run-demo.ts` has run end to end, because the footage, Bedrock access, SES identities and the SNS subscription do not exist yet. What was run is listed in `.scratch/safehaven-aerial/issues/13-demo-readiness.md` (Status notes). The suite stops with a plain `BLOCKED` line instead of faking a result.

## What the suite does

Run order inside one run, all against the **same footage**:

1. **Preflight.** Inputs set, footage configured, API reachable, Central Coordinator sign-in (Cognito), SNS has a confirmed email subscription.
2. **Case 1, matching.** The Parent description (and the photo, if `DEMO_CASE1_PHOTO` is set) is posted like the report page does. Expects a **Match Alert** within `DEMO_ALERT_TIMEOUT_SECONDS`. Also checks: the Drone was dispatched, the worker stored frames, Match Score at or above `matchThreshold`, reasoning and per-attribute detail, face signal (used when a photo is given), estimated location with error radius, annotated frame link fetches an image. Case 1 stays open.
3. **Case 2, non-matching.** A description of someone who is not in the footage. Waits the **full** window and expects **no** Match Alert. It also requires that the worker scored frames, so a silent worker cannot produce a false pass.
4. **Case 3, description-only variant.** Case 1's description with no photo. Expects a Match Alert with `faceUsed=false`. Skipped (with a message) when Case 1 has no photo, because Case 1 is then already description-only.
5. **Confirmation of Case 1's alert.** Asserts: SNS Publish `MessageId`; Parent email through SES (when `DEMO_PARENT_EMAIL` is set); Hindi announcement audio is MPEG audio with Devanagari text (or the exact error); confirmed frame kept; the Drone goes back to `patrolling`; deletion reported ok and independently verified (S3 prefix empty, Sighting and Match Alert rows gone, Rekognition collection gone); the Case item is a tombstone with no personal fields; the Case is no longer listed as open; no late worker writes; audit entries for the lifecycle and no personal data in them.
6. **Cleanup.** Closes any Case still open, then removes the demo's tombstones, audit rows, `confirmed/<caseId>/` frame and collections. `DEMO_KEEP_DATA=1` keeps tombstones and audit rows so you can look at them.

### Result words

| Word | Meaning |
| --- | --- |
| `PASS` | The check ran against the real services and the expectation held. |
| `FAIL` | **FAIL(behaviour).** It ran and the product did the wrong thing, or an expectation did not hold. |
| `BLOCKED(access)` | The real AWS call was refused for an account reason (Bedrock "Operation not allowed", SES identity not verified, expired credentials, missing IAM permission). The line prints the exact error and what it is waiting on. Not a product failure, and not a pass. |
| `BLOCKED(input)` | Something the team must supply: footage, the Case descriptions, a running backend, a confirmed SNS subscription, the SES sender address. |
| `WARN` | Ran, but a result needs a human look (for example the face signal was dropped although a photo was given). |
| `SKIP` | Not asserted, with the reason. |

Exit code: `0` all that ran passed, `1` at least one FAIL, `3` nothing failed but something is BLOCKED (not a pass).

## Environment variables

| Variable | Required | Default | Meaning |
| --- | --- | --- | --- |
| `DEMO_CASE1_DESCRIPTION` | yes | none | Parent description of a person who **is** in the footage. Write it the way a Parent would, for example `My son, about 8, blue jacket, red backpack`. |
| `DEMO_CASE2_DESCRIPTION` | yes | none | Description of someone who is **not** in the footage (different colours and items from everyone visible). |
| `DEMO_CASE1_PHOTO` | no | none | Path to a JPEG, PNG or WebP of the Case 1 person (the "missing child"), at most 5 MB. Without it Case 1 is description-only and Case 3 is skipped. |
| `DEMO_CASE3_DESCRIPTION` | no | Case 1's | Override for the description-only Case. |
| `DEMO_ALERT_TIMEOUT_SECONDS` | no | `180` | The window to wait for a Match Alert, and the window Case 2 must stay silent. Set it to **the clip length plus about 60 s**: the worker starts the loop at an arbitrary point, so the person can appear up to one full loop later. |
| `DEMO_API_URL` | no | `http://localhost:3001` | API under test. Use the Fargate HTTPS URL for the deployed run. |
| `DEMO_ZONE` | no | `main-gate` | Patrol Zone id sent as the last-seen zone (`config/zones.json`). |
| `DEMO_LANGUAGE` | no | auto | `en` or `hi`, passed as `languageHint`. |
| `DEMO_PARENT_EMAIL` | no | none | Parent email for the SES check. While SES is in the sandbox it must be a verified identity. Without it the Parent email is `SKIP`. |
| `DEMO_WORKER_START_SECONDS` | no | `60` | How long to wait for the worker's first stored frame. |
| `DEMO_DRONE_RETURN_TIMEOUT_SECONDS` | no | `180` | How long to wait for the Drone to be `patrolling` again. |
| `DEMO_KEEP_DATA` | no | off | `1` keeps tombstones and audit rows. |
| `AWS_PROFILE` | yes | none | `safehaven` locally. The suite makes read calls (S3 list, DynamoDB query, Rekognition DescribeCollection) as evidence, and deletes its own data in cleanup. |
| `SAFEHAVEN_CONFIG_DIR` | no | `../config` | Same variable the backend uses. Keep the local `config/` in step with what is deployed (the suite reads `matchThreshold` and table names from it). |

The coordinator password is read from `.secrets\coordinator-password.txt` (gitignored). Nothing secret is printed.

## Exact run order (local)

Prerequisites once: `npm install` in `backend/`, the worker venv from `worker/README.md`, the `safehaven` profile, Cognito set up (`scripts\setup-cognito.ps1`).

```powershell
# 0. Account access (Bedrock must PASS; Transcribe/SES are separate)
powershell -File scripts\verify-aws.ps1

# 1. Footage: check it, then set video.path in config\detection.json (see below)
powershell -File scripts\check-footage.ps1 -Path footage\demo.mp4

# 2. Backend + Drone simulator (terminal 1)
cd backend
$env:AWS_PROFILE = 'safehaven'
npm run build
npm start                       # http://localhost:3001/api/health

# 3. Worker (terminal 2): plays the footage in a loop
cd worker
$env:AWS_PROFILE = 'safehaven'
.\.venv\Scripts\python.exe -m safehaven_worker

# 4. The suite (terminal 3)
cd backend
$env:AWS_PROFILE = 'safehaven'
$env:DEMO_CASE1_DESCRIPTION = 'My son is about 8, blue jacket, red backpack'
$env:DEMO_CASE2_DESCRIPTION = 'My daughter is 5, green dress, yellow umbrella'
$env:DEMO_CASE1_PHOTO       = 'C:\path\to\missing-child.jpg'   # optional
$env:DEMO_ALERT_TIMEOUT_SECONDS = '180'
$env:DEMO_PARENT_EMAIL      = 'verified-recipient@example.com'  # optional, SES sandbox: must be verified
npx tsx --tsconfig ../demo/tsconfig.json ../demo/run-demo.ts
```

Other modes (same command plus a flag):

- `--preflight` checks inputs, footage, API, sign-in and SNS only. It creates nothing.
- `--cleanup-selftest` creates one throwaway Case from a reviewed Portfolio (no Bedrock needed) and proves the cleanup removes it. Run this first if you doubt the cleanup.

The suite does **not** start the backend or the worker. It detects them: a dead API gives `BLOCKED(input)` with the start command, and a worker that is not running (or cannot open `video.path`) gives a `FAIL` on "worker is analysing frames", because without the worker a "no alert" result would mean nothing.

### Against the deployed stack

After `deploy/README.md` steps 1 to 5, the worker runs inside the Fargate container with the footage baked into the image (`footage/` is copied by `deploy/Dockerfile`).

```powershell
cd backend
$env:AWS_PROFILE = 'safehaven'          # same account; used for read-only evidence and cleanup
$env:DEMO_API_URL = (Get-Content ..\config\aws.json -Raw | ConvertFrom-Json).deploy.apiUrl
# set the DEMO_CASE* variables as above
npx tsx --tsconfig ../demo/tsconfig.json ../demo/run-demo.ts
```

The suite runs from your machine, so the SNS subscription check and the evidence reads need an identity that can read the account's resources. The `safehaven` dev user cannot call `SNS:ListSubscriptionsByTopic` (that check then shows `SKIP` with the exact error). Use an admin profile if you want it.

## Wiring the footage

1. Put the clip at `footage/demo.mp4` (the `footage/` folder is gitignored except its README and is copied into the image).
2. Check it: `powershell -File scripts\check-footage.ps1 -Path footage\demo.mp4`. It opens the file with OpenCV, prints duration, fps and resolution, samples frames, runs real Rekognition `DetectLabels` (Person count) and `DetectFaces` on person crops, applies `faceQuality` from `config/detection.json`, and prints advice. A few cents at most. It exits 0 when the file is usable, 1 for a file problem, 2 when Rekognition is blocked.
3. Set `"video": { "path": "footage/demo.mp4" }` in `config/detection.json`. Relative paths resolve from the repository root; the worker refuses to start while it is empty or the file is missing.
4. Restart the worker. For the deployed stack rebuild and push the image (`deploy/README.md`, "Redeploy backend").

## What the footage needs

- **Real, pre-recorded video of real people from above, at low altitude.** No synthetic or generated people. Do not use footage you do not have the right to show. The video shows real people, so also consider asking the people filmed.
- **People large enough.** The worker only scores a person whose box is at least `worker.minCropPixels` (24 px) on the shorter side. For the **face signal** the face needs at least `faceQuality.minFacePixels` (**40 px**) on its shorter side, and rekognition must see a roughly frontal face (`maxPoseYaw` 45 degrees), sharp (`minSharpness` 40) and bright enough (`minBrightness` 30). In 1080p that means people roughly 150 px tall or more, so filmed from about 10 to 20 m with an oblique (not straight-down) view.
- **Clear clothing colours** on the known person (a bright jacket, a coloured backpack) so the description score has something to match. Avoid everyone wearing the same dark coat.
- **A known "missing child" person** who is visible for at least 5 consecutive seconds, more than once if possible, so 3 of the last 5 analysed frames (`window`) can pass. They should be walking toward or across the camera for part of the clip so a usable face appears. Use an adult playing the child if you cannot film a child (see the privacy note below), and say so in the video.
- **Other people in the scene** who look different from the known person, so Case 2 has real, scorable Candidates to reject.
- **2 to 3 minutes**, looping. Longer is fine. Under 2 minutes still works but the loop repeats quickly in the video.
- **Format:** H.264 MP4, 1280x720 or 1920x1080, 25 or 30 fps, no audio needed, under about 200 MB (it goes into the container image).
- **Same footage for all three Cases.** The two Cases only prove something if they run against the one clip.

### Footage checklist (tick before using a clip)

- [ ] I filmed it, or it is licensed for this use, and I can show it in a public video.
- [ ] People are filmed from above at low altitude, with an oblique or angled view (not straight down on heads).
- [ ] The known person is visible for 5 or more consecutive seconds, at least twice in the loop.
- [ ] Their face is at least about 40 px wide in the frame at some point and turned toward the camera for part of that time.
- [ ] Their clothing colours are clear (jacket, top, backpack) and different from most others in the scene.
- [ ] There are other people in the scene who look different.
- [ ] I can write one sentence a Parent would say about them (Case 1) and one sentence about a person who is not there (Case 2).
- [ ] I have a clear photo of the known person's face (optional, for the photo Case).
- [ ] The clip is 2 to 3 minutes, 720p or 1080p, H.264 MP4.
- [ ] `scripts\check-footage.ps1` runs without a FAIL and I have read every WARN.
- [ ] It is saved as `footage\demo.mp4` and `video.path` is set.

Privacy note for the footage: the system keeps all frames for up to 24 hours including bystanders' faces (ADR 0002). Real footage of other people therefore ends up in the S3 bucket during your tests. Delete test data when done (the suite's cleanup does this for its own Cases; the bucket lifecycle rule removes the rest within a day).

## Tuning when a Case fails

| Symptom | Likely cause | Change |
| --- | --- | --- |
| Case 1 gets no Match Alert, worker scored frames, best Match Score below 70 | Description does not fit the person well enough | Write a more specific description (colours, backpack); or lower `matchThreshold` in `config/detection.json` |
| Case 1 scored 0 frames | Worker could not score (Bedrock error in its log) | Read the worker log; fix access |
| Case 2 raises a false alert | The description matches a bystander | Make Case 2 more different; raise `matchThreshold` |
| Photo given but `faceUsed=false` (WARN) | Face too small, turned away, blurred | Re-check with `check-footage`; lower the camera, crop/zoom the clip, or lower `faceQuality.minFacePixels` (accuracy drops) |
| Match Alert arrives late | Loop started before the person appears | Raise `DEMO_ALERT_TIMEOUT_SECONDS` to clip length + 60 |
