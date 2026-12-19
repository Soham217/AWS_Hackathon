Status: ready-for-agent

# SafeHaven Aerial: drone-based lost child detection

## Problem Statement

At crowded winter fairs, Christmas markets and festivals, a **Parent** whose child goes missing is stressed and has no fast way to search a large venue. Event staff can only look on foot or watch fixed cameras. The **Parent** needs to report the child in seconds, and the **Central Coordinator** needs ranked, verifiable sightings of the child instead of scanning footage by hand. Staff also need a way to alert the **Parent**, security and nearby visitors once the child is found.

This is built for the WeMakeDevs x AWS Winter Hacks (theme: winter and the festive season). Using AWS services is mandatory, and the demo is a recorded video of 3 minutes or less showing who it is for, what it does, and where AWS fits. Submissions close Sunday 20 December at midnight IST.

## Solution

A **Parent** scans a QR code placed in a **Patrol Zone**, describes the missing child by voice or text in Hindi or English, and optionally uploads a photo. This creates a **Case** with a **Portfolio**. The **Central Coordinator** sees the **Case**, and the **Drone** is dispatched toward the last-seen area.

While any **Case** is open, the system analyzes the **Drone**'s video frames. It follows each person across frames as a **Sighting** and scores each frame against the **Portfolio**. The score combines a face similarity from Amazon Rekognition (when a reference photo and a usable face exist) with a description score from Amazon Bedrock (Nova 2 Lite). When enough frames of one **Sighting** pass a configurable threshold, the **Central Coordinator** gets a **Match Alert** with an annotated frame, both raw signals, the reasoning, and an estimated location on a map. The coordinator confirms or dismisses it. **Confirmation** emails the **Parent** and security through Amazon SNS, plays a Hindi announcement, returns the **Drone** to patrol, and deletes the **Case** data.

What is real and what is simulated:
- The video is a real pre-recorded drone file, played in a loop. There is one **Drone**.
- Only the **Drone**'s GPS position (and altitude) is simulated, behind a replaceable provider.
- Everything else is real: frame processing, S3, Rekognition, Bedrock, SNS, Polly, scoring and alerts. Nothing is mocked or faked.

## User Stories

1. As a **Parent**, I want to scan a QR code at the venue and land directly on the report page, so that I can report my child without searching for a form.
2. As a **Parent**, I want the QR code to tell the system which zone I am standing in, so that I do not have to describe where I am.
3. As a **Parent**, I want to adjust the last-seen point by tapping on a map, so that the search starts where I last saw my child.
4. As a **Parent**, I want to describe my child by speaking in Hindi, so that I can report quickly without typing while stressed.
5. As a **Parent**, I want to describe my child by speaking in English, so that I can use the language I am most comfortable with.
6. As a **Parent**, I want to type my description instead of speaking, so that I can report even where it is too noisy to speak.
7. As a **Parent**, I want the system to detect whether I spoke Hindi or English automatically, so that I do not have to pick a language.
8. As a **Parent**, I want the page to appear in my browser's language, with a way to switch, so that I can read it easily.
9. As a **Parent**, I want to optionally upload one or more photos of my child, so that the system can use my child's face when I have one.
10. As a **Parent**, I want to be able to report with no photo at all, so that I am not blocked when I do not have one on hand.
11. As a **Parent**, I want to give my email address, so that I am alerted when my child is found.
12. As a **Parent**, I want a single short notice on the report page saying photos and details are used only to find my child and are deleted within 24 hours or when my child is found, so that I know how my data is handled without an extra click.
13. As a **Parent**, I want the system to turn what I said into a structured description (clothing, colours, backpack, height, age, other details), so that I can review what it understood.
14. As a **Parent**, I want to correct the structured **Portfolio** before submitting, so that mistakes in understanding do not misdirect the search.
15. As a **Parent**, I want a confirmation that my **Case** was received, so that I know help is on the way.
16. As a **Parent**, I want an email when my child is found, with the zone, time, a map link and a link to the annotated frame, so that I can go to my child immediately.
17. As a **Central Coordinator**, I want to sign in with a secure login, so that only authorized staff can see children's data.
18. As a **Central Coordinator**, I want to see every new **Case** the moment it is created, so that I can respond immediately.
19. As a **Central Coordinator**, I want to see the **Portfolio**, photo and last-seen point of each **Case**, so that I know who we are looking for.
20. As a **Central Coordinator**, I want to see the venue map with **Patrol Zones** and the **Drone**'s live position and state, so that I know where the search coverage is.
21. As a **Central Coordinator**, I want the **Drone** dispatched toward the last-seen point when a **Case** opens, so that the search begins near where the child was lost.
22. As a **Central Coordinator**, I want the dispatch to choose the nearest available **Drone** by distance, so that the response is as fast as possible even when more drones are added later.
23. As a **Central Coordinator**, I want the **Drone** to orbit the target area after arriving, so that the surrounding area is covered.
24. As a **Central Coordinator**, I want video analysis to run whenever any **Case** is open, whatever the **Drone** is doing, so that a child spotted while the **Drone** is still flying is not missed.
25. As a **Central Coordinator**, I want no frames analyzed when no **Case** is open, so that cost and data handling are minimized.
26. As a **Central Coordinator**, I want to see **Match Alerts** ranked by **Match Score**, so that I review the likeliest first.
27. As a **Central Coordinator**, I want each **Match Alert** to show an annotated frame with a bounding box around the **Candidate**, so that I can see who the system means.
28. As a **Central Coordinator**, I want each **Match Alert** to show the face similarity and the description score separately, so that I understand why it scored as it did.
29. As a **Central Coordinator**, I want the description score to come with per-attribute reasoning (for example "navy jacket: yes, backpack: not visible"), so that I can judge it quickly.
30. As a **Central Coordinator**, I want each **Match Alert** to say whether the face signal was used, so that I know when it relied on description alone.
31. As a **Central Coordinator**, I want an estimated location with an error radius on the map for each **Match Alert**, so that I can send staff to the right place.
32. As a **Central Coordinator**, I want an **Match Alert** to appear only when several frames of the same **Sighting** pass the threshold, so that a single bad frame does not raise a false alarm.
33. As a **Central Coordinator**, I want to confirm a **Match Alert**, so that the child is declared found and everyone is notified.
34. As a **Central Coordinator**, I want to dismiss a **Match Alert** and have the **Case** stay open, so that the search continues when the sighting was wrong.
35. As a **Central Coordinator**, I want a dismissed **Candidate** not to immediately re-alert on the same **Sighting**, so that I am not flooded with repeats.
36. As a **Central Coordinator**, I want to close a **Case** manually as "found elsewhere", so that a child found by other means does not keep the system running.
37. As a **Central Coordinator**, I want a **Case** to close and delete its data automatically after a configurable timeout, so that stale **Cases** do not keep consuming cost or holding data.
38. As a **Central Coordinator**, I want confirming a match to send an email through SNS to the **Parent** and to event security, so that both are told at once.
39. As a **Central Coordinator**, I want that email to include the child's details, the zone, the time, a map link and a link to the annotated frame, so that recipients can act without opening the console.
40. As a **Central Coordinator**, I want confirming a match to play a Hindi announcement describing the child and zone through my browser, so that people nearby can help identify the child.
41. As a **Central Coordinator**, I want the announcement to leave out the photo and include the name only if the **Parent** supplied it, so that the child's exposure is limited.
42. As a **Central Coordinator**, I want the **Drone** to return to its patrol route after **Confirmation**, so that it is available for the next **Case**.
43. As a **Central Coordinator**, I want all of a **Case**'s stored images, frames and face data deleted on **Confirmation**, so that children's data does not linger.
44. As a **Central Coordinator**, I want multiple **Cases** open at once, so that the system works when more than one child is missing.
45. As event security, I want an email alert on **Confirmation** with all the details, so that I can reach the child.
46. As an event owner, I want an audit log of who viewed or acted on which **Case**, so that access to children's data is accountable.
47. As an event owner, I want all stored objects encrypted, buckets private, and links in alerts to be short-lived, so that data cannot be read by outsiders.
48. As an event owner, I want stored objects to expire automatically after 24 hours as a backstop, so that data is deleted even if something fails.
49. As a developer, I want match weights, thresholds and frame-window settings in one detection config, so that I can tune accuracy without changing code.
50. As a developer, I want the Bedrock model ID in config, so that I can switch from Nova 2 Lite to another model if accuracy is poor.
51. As a developer, I want the frames-per-second analysis rate and the **Case** timeout in config, so that I can control AWS cost.
52. As a developer, I want the simulation (zones, waypoints, speed, altitude per waypoint, orbit radius, camera pitch and field of view) in a separate config, so that I can change the demo scenario freely.
53. As a developer, I want the **Drone**'s GPS to come from a swappable provider, so that real device GPS can replace the simulation later without changing anything downstream.
54. As a developer, I want transcription behind a swappable provider, so that Amazon Transcribe can be plugged in when its access opens, with typed description working until then.
55. As a developer, I want the match decision to be a pure, testable function of config and signal values, so that I can verify tuning changes quickly.
56. As a developer, I want a dedicated least-privilege IAM role for the app instead of the root credentials, so that a leak cannot compromise the account.
57. As a developer, I want a budget alert at a low amount, so that runaway analysis cost is caught early.
58. As a hackathon judge, I want to see two demo **Cases** run against the same footage (one that matches a person in the video and one that matches nobody), so that I can see the system is not faked.
59. As a hackathon judge, I want to see where each AWS service is used, so that I can score the AWS usage criterion.

## Implementation Decisions

**Domain vocabulary.** Use the terms in the project glossary throughout: **Case**, **Parent**, **Portfolio**, **Central Coordinator**, **Drone**, **Patrol Zone**, **Dispatch**, **Candidate**, **Sighting**, **Match Score**, **Match Alert**, **Confirmation**. Avoid the synonyms the glossary lists.

**Architecture** (ADR 0001).
- The React (Vite) frontend with Tailwind and Leaflet is hosted on Amplify (mandatory).
- The Express API (TypeScript, CommonJS, layered into routes, controllers, services and utilities), the 1 Hz **Drone** simulator and the Python video worker (OpenCV, ffmpeg, boto3) run together in one container on ECS Fargate, reached over HTTPS from the frontend.
- DynamoDB replaces SQLite and Prisma. It holds cases, drones and matches.
- Amazon Cognito provides the **Central Coordinator** login. The **Parent** flow is anonymous.
- Regions and models: us-east-1. Account checks showed Rekognition, SNS, Polly (Hindi voices: Kajal, Aditi, Arjun, Kiara) and Bedrock model listings working. Transcribe returned a subscription error and is deferred.

**Modules and interfaces.**
- **Case service**: creates, reads, closes and deletes **Cases**; owns the **Case** lifecycle (open, confirmed, closed as found elsewhere, timed out). Dismissal never closes a **Case**.
- **Portfolio extraction**: Bedrock turns the transcript or typed text (Hindi or English) into the structured **Portfolio**, which the **Parent** can edit before submitting.
- **Transcription provider** (interface): input is audio, output is text plus detected language. The Amazon Transcribe implementation (with language identification between English and Hindi) is added when access opens. Typed text is the interim channel.
- **GPS provider** (interface): returns the **Drone**'s position and altitude. Two implementations: `simulated` (movement along waypoint loops) and `device` (built later).
- **Fleet simulator**: ticks once per second. **Drone** states are `patrolling`, `dispatched` and `returning`. There is no `scanning` state, because analysis depends on open **Cases**. **Dispatch** picks the K nearest available **Drones** by distance (K is configurable; there is one **Drone** in the demo, but the selection logic is kept). After arrival the **Drone** orbits a configurable radius. After **Confirmation**, manual close or timeout it returns to its patrol loop.
- **Frame worker**: reads frames from the pre-recorded video (looped) at `analysisFps` (default 1), but only while at least one **Case** is open. Playback continues while idle.
- **Person detection and tracking**: Rekognition `DetectLabels` supplies Person bounding boxes. A tracker links boxes across consecutive frames into a **Sighting**.
- **Face signal**: `DetectFaces` checks face quality (size, sharpness, brightness, pose) first. Frames below the limits skip the face comparison. A usable face is compared against the reference photo(s) using Rekognition `CompareFaces`, or a per-**Case** face collection when several photos are provided. The result is a face similarity.
- **Description signal**: Bedrock Nova 2 Lite receives the **Candidate** crop and the **Portfolio** text and returns, with a fixed schema and temperature 0, a description score (0 to 100) plus per-attribute reasoning.
- **Match decision** (ADR 0003): a pure function. Inputs are the two signals and the detection config. It blends them with configured weights into the **Match Score**. When there is no reference photo, or the face similarity is below `minFaceSimilarity` or no usable face exists, the face signal is dropped and the description score alone decides. A **Match Alert** is raised when at least 3 of the last 5 frames of one **Sighting** are at or above `matchThreshold`. All of these numbers live in config.
- **Location estimator**: projects the **Candidate** box center to the ground using the **Drone**'s simulated position, its altitude at that moment, and the configured camera pitch (default 90 degrees, straight down) and field of view, assuming flat ground. The result is shown as an estimate with an error radius.
- **Match alert service**: stores ranked **Match Alerts** with the annotated frame, both signals, reasoning, location and timestamp. A dismissed **Sighting** does not re-alert immediately.
- **Confirmation workflow**: on **Confirmation**, publishes an SNS email (details, zone, time, Google Maps link, short-lived presigned link to the annotated frame) to the **Parent** and the fixed security address from config; generates the Hindi announcement (Bedrock translates the **Portfolio**, Polly voice Kajal) and returns audio for playback in the coordinator's browser; returns the **Drone** to patrol; deletes the **Case**'s S3 objects, face collection and records.
- **Announcement content**: zone and description in Hindi, no photo, name only if given.
- **Detection config**: weights for each signal, `matchThreshold`, `minFaceSimilarity`, frame-window size and required passes, `analysisFps`, `caseTimeoutMinutes` (default 30), Bedrock model ID (default Nova 2 Lite), face-quality limits.
- **Simulation config**: venue bounds, **Patrol Zones** and waypoint loops, **Drone** speed, altitude per waypoint, orbit radius, K, camera pitch and field of view.
- **Notifications**: email only through SNS. SMS is excluded because Indian sender registration cannot be completed in time.
- **Cost**: analysis only runs while a **Case** is open. A budget alert of 20 USD is emailed to the team.

**Trust and privacy** (ADR 0002).
- A single notice on the intake page (no consent checkbox), shown in the page language.
- All objects are encrypted with KMS in private S3 buckets, with an S3 lifecycle rule expiring objects after 24 hours.
- All **Case** data is deleted on **Confirmation** (and on close or timeout).
- Raw video chunks and all frames are retained for up to 24 hours, which includes bystanders' faces. This is a deliberate choice and is disclosed in the project writeup rather than concealed.
- Rekognition is less reliable on children and needs a minimum face size of roughly 40 pixels, so human confirmation is mandatory and the console says so.
- India's DPDP Act has rules on children's data. The team has not verified how they apply, and the writeup makes no compliance claim.

**Languages.** Intake page language follows the browser with a switch. Speech is Hindi or English. The announcement is Hindi. The console is English.

**Data model.** Entities are cases (with **Portfolio**, status, last-seen point, contact email), drones (state, position), sightings, match alerts (score, signals, reasoning, location, frame reference, decision) and an audit log.

## Testing Decisions

**What makes a good test.** Test external behaviour at the API boundary, not internal structure. Tests call the real AWS services, in line with the "nothing is mocked or faked" rule.

**The seam.** One seam, the highest available: the backend HTTP API with the real AWS services behind it. A test creates a **Case** (a **Portfolio** from typed text, with and without a photo), lets the worker process the footage, and asserts on the result: **Match Alerts** and their ranking, the **Match Score** and both raw signals, the estimated location, and the **Confirmation** effects (the SNS email, the Polly audio, the **Drone** state returning to `patrolling`, and the deletion of data).

**Also tested directly.**
- The match decision, as a pure function over config and signal values. Cases: face signal dropped when there is no photo, below `minFaceSimilarity` or no usable face; the 3-of-5 window rule; weight changes moving the outcome; a threshold change moving the outcome.
- The simulator's **Dispatch** selection (nearest available), state transitions and return to patrol.
- The location projection with known altitude, pitch and field of view.

**Provider interfaces.** The transcription and GPS providers are exercised through the same API (typed description until Transcribe is available; the simulated GPS provider).

**Demo scenarios as acceptance tests.**
1. A **Case** whose description matches a person in the footage produces a **Match Alert**, with or without a photo.
2. A **Case** whose description matches nobody produces no **Match Alert**.
3. Dismissing a **Match Alert** leaves the **Case** open; **Confirmation** deletes the data.

**Prior art.** None; the folder has no code yet.

## Out of Scope

- A real drone fleet, a live camera feed, real GPS and real flight control.
- More than one video feed or more than one **Drone** in the demo, and multi-drone corroboration of a **Sighting**.
- SMS, WhatsApp or push notifications.
- A physical loudspeaker, since the announcement plays through the coordinator's browser.
- Languages beyond Hindi and English.
- A parent-facing status or delete page, and a consent checkbox.
- Discarding non-matching frames immediately (ADR 0002 retains them for 24 hours).
- Nova 2 Sonic conversational voice intake.
- A claim of legal compliance with India's DPDP Act.
- Camera calibration beyond the configured pitch and field of view, and terrain-aware ground projection.

## Further Notes

- Open facts: the pre-recorded footage and a description of who is in it (to be supplied later), Transcribe access (expected within hours), and the team email for the budget alert.
- The demo uses the two Cases above against the same footage. The video must show where AWS fits and is capped at 3 minutes.
- Fast-track interviews at Amazon need the student to graduate in 2027 or 2028. This depends on the team, not on the app.
- The ADRs (0001 to 0003) and the glossary are the sources of truth for architecture, retention and scoring decisions. Raise any conflict with them rather than silently overriding.
- Before building, create the dedicated IAM role (the account is currently signed in as root), the S3 bucket with encryption and the 24-hour lifecycle rule, the SNS topic with email subscriptions, and the budget alert. Test an actual Nova 2 Lite invoke call, since listing a model does not prove access.
