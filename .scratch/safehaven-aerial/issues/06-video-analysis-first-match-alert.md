# 06: Video analysis to first Match Alert (description only)

**What to build:** The core detection path, with no face signal yet. A pre-recorded video plays in a loop. While at least one **Case** is open (whatever the **Drone** is doing), the Python worker samples frames at `analysisFps` (default 1) and sends them to S3. Rekognition `DetectLabels` finds people, a tracker links them across frames into **Sightings**, and Bedrock Nova 2 Lite scores each **Candidate** crop against the **Portfolio** with per-attribute reasoning. The pure match decision (config-driven threshold, at least 3 of the last 5 frames for one **Sighting**) raises a **Match Alert**, shown in the console with an annotated frame. When no **Case** is open nothing is analyzed. See ADR 0003.

**Blocked by:** 02: Walking skeleton, typed Case to Portfolio

**Status:** ready-for-agent

- [ ] With no open **Case**, no frames are sent to Rekognition or Bedrock
- [ ] With an open **Case**, frames are analyzed at the configured rate
- [ ] A person is tracked across consecutive frames as one **Sighting**
- [ ] Each **Candidate** gets a description score plus per-attribute reasoning, returned in a fixed schema at temperature 0
- [ ] A **Match Alert** is raised only when the configured number of recent frames of one **Sighting** pass the threshold
- [ ] The console shows the **Match Alert** with an annotated frame (bounding box), the description score and the reasoning
- [ ] The match decision is a pure function, with direct tests for the window rule and for threshold changes from config
- [ ] An API test with a description that matches the footage produces an alert, and one that matches nobody produces none (once footage is available, using the same test)
