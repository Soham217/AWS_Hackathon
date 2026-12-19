# 10: Confirmation outputs

**What to build:** Everything that happens on **Confirmation**. An SNS email goes to the **Parent** and to the fixed security address (details, zone, timestamp, a Google Maps link, and a short-lived presigned link to the annotated frame). A Hindi announcement is generated (Bedrock translates the **Portfolio**, Polly voice Kajal speaks it) and plays in the coordinator's browser, including the zone and description, no photo, and the name only if the **Parent** gave one. The **Drone** returns to patrol. All **Case** data is then deleted: S3 objects, face collection and records.

**Blocked by:** 05: Fleet simulator and Dispatch, 09: Coordinator review

**Status:** ready-for-agent

- [ ] Confirming a match delivers an email to the **Parent** and to security through SNS, with every listed detail
- [ ] The frame link in the email expires after a short time
- [ ] A Hindi announcement plays in the browser and matches the **Portfolio**, with no photo
- [ ] The **Drone** returns to `patrolling` after **Confirmation**
- [ ] After **Confirmation**, no S3 objects, face collection or records remain for that **Case**
- [ ] An API test confirms a match and asserts the email publish, the audio output, the **Drone** state and the deletion
