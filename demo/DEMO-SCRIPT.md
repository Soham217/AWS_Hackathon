# Demo video script (3:00 maximum, target 2:52)

Judges see only this video. It must show what the product does, who it is for, and where AWS fits. Show real screens only. If something is blocked, say so on screen; do not fake output. Anything cut or sped up gets a caption ("sped up", "cut: waiting for analysis").

## Before you record

- [ ] `demo/PREFLIGHT.md` is ticked down to "record the video".
- [ ] `demo/run-demo.ts` passed (or you know exactly what is BLOCKED and which fallback below applies).
- [ ] Two browser windows: **Phone** (use the real phone, or Chrome device mode at 390x844) on `https://<amplifyUrl>/report?zone=main-gate`, and **Console** on `https://<amplifyUrl>/console`, signed in (`.secrets\coordinator-password.txt`, do not show the password).
- [ ] A printed or on-screen QR for the zone: `$env:PUBLIC_REPORT_URL='https://<amplifyUrl>'; node scripts\make-zone-qr.mjs` writes `zone-qr\main-gate.png`.
- [ ] A terminal showing the worker log: deployed `aws logs tail /ecs/safehaven-backend --follow --since 5m` (admin profile), or locally the worker terminal. Logs hold no images, emails or descriptions.
- [ ] The architecture slide open: `demo/architecture.md` rendered, or a slide built from its ASCII diagram.
- [ ] **Case 2 (the non-matching Case) started before you record**, so it has already run for the full window (`DEMO_ALERT_TIMEOUT_SECONDS`). Create it on the phone page with `DEMO_CASE2_DESCRIPTION`. It stays open; the console shows it with no Match Alert.
- [ ] The Drone is `patrolling` and no other Case is open (except Case 2). Delete leftovers with `Close` in the console.
- [ ] Time the worker loop: know at what second of the clip the known person appears, so shot 4 is short. If the wait is long, record it and speed it up with a caption.
- [ ] Screen recorder at 1080p, system audio on (the Hindi announcement must be audible), microphone for narration.

## Shot list

| # | Time | Length | On screen | Say (English, short) | AWS to name |
| --- | --- | --- | --- | --- | --- |
| 1 | 0:00 | 15 s | Title card "SafeHaven Aerial", then a still of the crowded winter fair footage | "At a winter fair, a child goes missing in a crowd. This is SafeHaven Aerial, for parents and event staff. A parent reports in seconds, and a drone's video is searched for the child." | none |
| 2 | 0:15 | 25 s | Phone: the QR on screen, scan, report page opens with the zone chosen. Tap **Speak**, say the description in Hindi, **Stop**. The text appears, then **Next** and the Portfolio editor. Add the photo, tap the map, **Send report**. | "The parent scans the QR code in their zone and speaks in Hindi. Transcribe turns it into text, and Bedrock structures it into a description the parent can correct. The photo goes to S3, encrypted with KMS." | Amazon Transcribe, Amazon Bedrock, Amazon S3, AWS KMS, Amplify (hosting) |
| 3 | 0:40 | 18 s | Console, signed in: **Open Cases** shows the new Case with its Portfolio and photo. **Drone fleet** map: Drone state turns `dispatched` and moves to the last-seen point. | "Staff sign in with Cognito and see the Case at once. The drone is dispatched to where the child was last seen. The drone's position is simulated; the video is real." | Amazon Cognito, DynamoDB, ECS Fargate |
| 4 | 0:58 | 15 s | Split screen: worker log (frames analysed, Sightings) beside the console. Caption if sped up. | "While a Case is open, the worker analyses video frames. Rekognition finds people. Rekognition checks faces, and Bedrock scores each person against the description." | Rekognition DetectLabels, DetectFaces, SearchFacesByImage; Bedrock |
| 5 | 1:13 | 32 s | Console **Match Alerts**: the ranked alert. Zoom on the boxed frame, then **Face similarity**, **Description score**, **Match Score**, the attribute table (Expected, Observed, Match), the reasoning line, and the location map with the error radius. | "A Match Alert appears only when several frames of the same person agree. It shows the boxed frame, the face similarity and the description score separately, why it scored that way, and an estimated location with an error radius. Faces are less reliable on children, so a person must confirm." | Rekognition, Bedrock; DynamoDB |
| 6 | 1:45 | 30 s | Click **Confirm**, accept the dialog. The result card: "Confirmed. The Drones return to patrol.", security email and Parent email lines, **Hindi announcement** with text, press play (audio audible). Show the email in an inbox. Drone returns to `patrolling` on the map. Card line "deleted (photos, frames, face collection and records)". | "Confirm. Security and the parent get an email through SNS and SES. Bedrock writes a Hindi announcement and Polly reads it aloud. The drone returns to patrol and the child's data is deleted." | Amazon SNS, Amazon SES, Amazon Bedrock, Amazon Polly (voice Kajal) |
| 7 | 2:15 | 15 s | Console: the already-open Case 2 with **No Match Alerts**. Show the worker log line count, or the suite's table row for Case 2. | "A second case, for a child who is not in the video, ran for the same time on the same footage. No false alert." | Rekognition, Bedrock |
| 8 | 2:30 | 15 s | `demo/architecture.md` diagram | "Amplify hosts the app. A Fargate container runs the API, the drone simulator and the worker. Data is in DynamoDB and S3, encrypted by KMS and deleted within 24 hours. Rekognition, Bedrock, Transcribe, Polly, SNS and SES do the work, with Cognito for sign-in, CloudWatch for logs and IAM for access." | All |
| 9 | 2:45 | 7 s | End card: repo URL, "built for WeMakeDevs x AWS Winter Hacks". Say limits in one line. | "One simulated drone, faces less reliable on children, a human always confirms. Details in the writeup." | none |

Total 2:52. Never exceed 3:00; if over, shorten shot 4 first.

## Per-shot detail

### 1. Who it is for (0:00 to 0:15)
- Clicks: none. Fade from the title card to a frame from the footage.
- First sentence must say who it is for: parents and event staff at crowded winter events.
- Fallback: none needed.

### 2. Parent reports (0:15 to 0:40)
- URL: `https://<amplifyUrl>/report?zone=main-gate` (the QR encodes exactly this).
- Clicks: scan QR, **Speak**, speak 1 or 2 sentences (the `DEMO_CASE1_DESCRIPTION` meaning, in Hindi), **Stop**, wait for the text, **Next**, check clothing/backpack, add the photo under "Photos of your child", optional email, check the map point, **Send report**. The page shows "Your report has been received".
- Shorten by cutting the wait after **Stop** (caption "sped up").
- **Fallback, Transcribe blocked** (`transcription_unavailable` or a subscription error): the page says to type. Type the description instead and say "voice input uses Transcribe; access is pending for this account". Do not show a fake transcript.
- **Fallback, Bedrock blocked**: Case creation fails with the real error (`502 portfolio_extraction_failed ... Operation not allowed`). There is no honest workaround, because the description score also needs Bedrock. Do not record until access is granted. Show the error in the video only if you cannot get access, and say the system is blocked at account level.

### 3. Console, Case and Drone (0:40 to 0:58)
- URL: `https://<amplifyUrl>/console`. The Case list and the fleet map poll the API.
- Point at: the Case row, the Drone marker moving, state `dispatched`.
- Say plainly that the drone position is simulated.
- Fallback, console empty: sign-in problem. Re-run `scripts\smoke-test-deployed.ps1`; check CORS (`CORS_ORIGINS` includes the Amplify URL).

### 4. Worker analysing (0:58 to 1:13)
- Terminal: `aws logs tail /ecs/safehaven-backend --follow --since 5m --profile <admin>`; locally the worker window.
- Point at frame and Sighting lines (JSON lines). Keep the terminal font large.
- Fallback, no frames appear: worker not running or `video.path` wrong. Fix first (`demo/PREFLIGHT.md`); a silent worker cannot be a demo.

### 5. The Match Alert (1:13 to 1:45)
- Panel: **Match Alerts**. Zoom on the boxed person, the three score fields, the attribute table, the map circle.
- If the photo Case shows the face signal as not used (face too small), say "the face signal was dropped, the description decided alone" (ADR 0003). That is honest and still correct.
- Fallback, alert slow: cut the wait and caption it. If it never fires, the footage or description is wrong: see the tuning table in `demo/README.md`.

### 6. Confirmation (1:45 to 2:15)
- Click **Confirm**, accept "Confirm that this is the missing child?". Wait for the card.
- Show: security email line (SNS MessageId), Parent email line, **Hindi announcement** text, press the play control, the "deleted" line, the Drone back to `patrolling`.
- **Fallback, SNS has no confirmed subscription:** Publish still returns a MessageId but no email arrives. Show the card's MessageId and say so. Fix before recording if you can (`PREFLIGHT.md`).
- **Fallback, SES sandbox or unverified sender:** the Parent line shows the exact SES error (for example "Email address is not verified"). Say "the parent email needs SES verification in this account" and show the security email instead. Better: verify the recipient and set `notifications.sesSenderEmail` first.
- **Fallback, announcement failed:** the card shows the stage and exact error (Bedrock or Polly). Say so. Do not play any other audio.
- Show an inbox with the real email, redacting any address you do not want public.

### 7. No false alert (2:15 to 2:30)
- Case 2 was created before the recording with `DEMO_CASE2_DESCRIPTION`. Show its row under **Open Cases** and "No Match Alerts" for it, and the suite's PASS line "Case 2: no Match Alert in the same window" if you have it.
- Say how long it ran. Do not imply it ran live during these 15 seconds.

### 8. Where AWS fits (2:30 to 2:45)
- Slide: `demo/architecture.md`. Name each service once, in the order of the diagram. Ten seconds is enough for the list if you read it steadily.

### 9. Close (2:45 to 2:52)
- Say the limits (one simulated Drone, faces less reliable on children, human confirms, frames kept up to 24 hours including bystanders) in one breath, point to the writeup.

## Service coverage check (every service named on screen or in narration)

- [ ] S3, KMS: shot 2 and shot 8
- [ ] Rekognition (DetectLabels, DetectFaces, SearchFacesByImage): shot 4, 5, 7
- [ ] Bedrock (Nova 2 Lite): shots 2, 4, 5, 6
- [ ] Transcribe: shot 2
- [ ] SNS, SES: shot 6
- [ ] Polly: shot 6
- [ ] Cognito: shot 3
- [ ] DynamoDB: shot 3, 8
- [ ] Amplify: shot 2, 8
- [ ] ECS Fargate: shot 3, 8
- [ ] CloudWatch Logs, IAM: shot 4 and shot 8
