# 13: Demo readiness

**What to build:** The hackathon deliverables. The team's footage is wired in as the video source. The two demo **Cases** run against the same footage as acceptance tests: one whose description matches a person in the video (produces a **Match Alert**) and one that matches nobody (produces none). The repo writeup discloses the bystander-retention trade-off (ADR 0002), that Rekognition is less reliable on children, and makes no legal-compliance claim. A script for the demo video of 3 minutes or less shows who it is for, what it does, and where each AWS service is used.

**Blocked by:** 07: Face signal, 08: Location estimate, 10: Confirmation outputs, 11: Privacy and audit hardening (12: Voice intake is optional for this ticket)

**Status:** ready-for-agent

- [ ] The supplied footage plays as the **Drone**'s video source
- [ ] The matching **Case** yields a **Match Alert**, and the non-matching **Case** yields none, both asserted by tests against the real services
- [ ] Confirming the matching alert shows the email, announcement, **Drone** return and deletion end to end
- [x] The writeup states what is real and what is simulated (only the **Drone**'s GPS), the retention trade-off, and the accuracy limits
- [x] A demo script of 3 minutes or less names every AWS service used and where it appears
- [ ] The repo, writeup and video are ready before Sunday 20 December, midnight IST

## Status notes (prepare-only pass)

Prepared and checked: nothing below claims an end-to-end run. The footage, Bedrock access, SES identities and the SNS subscription do not exist yet, so no demo Case has been run.

Ticked above (what exists, not what has run):
- Writeup: `WRITEUP.md` states what is real and simulated (only the Drone's GPS), the ADR 0002 retention trade-off including bystanders' faces, and the accuracy limits. It still has **[TEAM]** markers (built-during-the-event statement, footage source and licence, deployed URLs, verification results) that only the team can fill in.
- Demo script: `demo/DEMO-SCRIPT.md` is 2:52 and names every AWS service with where it appears. The video itself is not recorded.

Left unchecked, and why:
- **Footage plays as the Drone's video source**: waiting on the footage (`video.path` is empty). Wiring is ready: `footage/` (gitignored, copied into the image by `deploy/Dockerfile`), `scripts/check-footage.ps1`, docs in `demo/README.md` and `config/README.md`. `check-footage` was run against a real freely licensed video (Wikimedia Commons, "Tampere Market Hall at Christmas Time", CC BY 3.0, downloaded to the gitignored `worker/tmp/`) with real Rekognition DetectLabels and DetectFaces, so the script is proven. The worker itself was not run on any footage.
- **Matching and non-matching Cases yield / do not yield a Match Alert, asserted against real services**: `demo/run-demo.ts` is written and typechecked. Run so far: preflight, the BLOCKED(access) path (real API, real Cognito, `502 portfolio_extraction_failed ... Operation not allowed` from Bedrock, reported as BLOCKED with that exact error) and `--cleanup-selftest` (a throwaway Case created and removed against real DynamoDB, S3 and Rekognition). Cases 1 to 3 never ran. Waiting on: footage, Bedrock access.
- **Confirmation end to end**: assertions are written (SNS MessageId, SES, announcement audio, Drone return, deletion and tombstone, audit). Never executed. Waiting on: footage, Bedrock (also the announcement text), SES verified sender and recipient, a confirmed SNS subscription.
- **Repo, writeup and video ready before Sunday 20 December midnight IST**: waiting on everything above plus deploy (Docker not installed), the $20 budget alert, and git (the workspace is not a git repository). `demo/PREFLIGHT.md` lists the order.

Changes outside this ticket's own files, made to wire the footage: `deploy/Dockerfile` (`COPY footage`; untested, Docker is not installed), `.dockerignore` (`worker/tmp`, `worker/.venv`, `worker/.pytest_cache`, `demo`), `.gitignore` (`footage/*`), `backend/tsconfig.test.json` (includes `../demo/lib` so the classifier's unit test typechecks), README and config README (pointers, one typo fix).
