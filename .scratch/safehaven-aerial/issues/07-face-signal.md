# 07: Face signal

**What to build:** Add the face match to the **Match Score**. Reference photos from the **Case** are used with Rekognition. A face quality check (`DetectFaces`: size, sharpness, brightness, pose) decides whether a face in a **Candidate** crop is usable. A usable face is compared with the reference photo(s) (a per-**Case** face collection when several photos exist). The face similarity is blended with the description score using the configured weights. When there is no photo, no usable face, or similarity below `minFaceSimilarity`, the face signal is dropped and the description score alone decides. The console shows both raw signals and says whether the face signal was used. See ADR 0003.

**Blocked by:** 04: Full Parent intake, 06: Video analysis to first Match Alert (description only)

**Status:** ready-for-agent

- [ ] A **Case** with a reference photo gets a face similarity for **Candidates** that have a usable face
- [ ] Low-quality or too-small faces skip the comparison instead of being scored
- [ ] The **Match Score** is the weighted blend from config, and changing the weights changes the outcome
- [ ] A **Case** with no photo is scored on the description alone
- [ ] Each **Match Alert** shows the face similarity, the description score, the final **Match Score**, and whether the face signal was used
- [ ] The per-**Case** face collection is removed when the **Case** ends
- [ ] Direct tests cover the face-signal-dropped rules in the pure match decision
