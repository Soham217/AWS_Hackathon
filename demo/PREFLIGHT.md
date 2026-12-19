# Final pre-flight checklist

Do these in order. Each box is something that must be true before you record and submit. Tick only what you saw pass. Open items from tickets 01 to 12 are mapped to where they land.

**Deadline: Sunday 20 December, midnight IST.** Submit the repo, the writeup (`WRITEUP.md`) and the demo video (3:00 or less). Work must have been built during the event window (17 December 8 AM IST to 20 December).

Placeholders: `<TEAM_EMAIL>` the team email, `<SENDER>` the SES sender address, `<AMPLIFY_URL>` like `https://main.dxxxx.amplifyapp.com`, `<ADMIN_PROFILE>` an admin-capable AWS CLI profile. Account `397759109580`, region `us-east-1`.

## A. Account access (blocks everything else)

- [ ] **Bedrock access works.** `powershell -File scripts\verify-aws.ps1` prints PASS for every service, including a real Nova 2 Lite invoke. Today it fails with `ValidationException: Operation not allowed`. Case creation and every Match Alert need this, and there is no honest workaround. Ask AWS Support or the hackathon organisers if it is still blocked.
- [ ] **Transcribe is enabled.** `aws transcribe list-transcription-jobs --max-results 1 --profile safehaven --region us-east-1` returns a list, not `SubscriptionRequiredException`. Then record a Hindi sentence on the report page and see the text come back. If it stays blocked, voice input is off for the demo: set `"transcription": { "enabled": false }` in `config/detection.json` and show typing (the page then tells the Parent to type).
- [ ] **SES sender verified.** `aws sesv2 create-email-identity --email-identity <SENDER> --region us-east-1 --profile <ADMIN_PROFILE>`, click the link in the verification email, then `aws sesv2 get-email-identity --email-identity <SENDER> --region us-east-1 --query VerifiedForSendingStatus` shows `true`.
- [ ] **SES recipient verified (sandbox).** The account is in the SES sandbox, so verify the Parent test address the same way (`create-email-identity` with that address and click the link). Check the production access status: `aws sesv2 get-account --region us-east-1 --query ProductionAccessEnabled`.
- [ ] **`notifications.sesSenderEmail` set** to `<SENDER>` in `config/detection.json` (empty means the Parent email is skipped).
- [ ] **SNS subscription confirmed.** `aws sns subscribe --topic-arn arn:aws:sns:us-east-1:397759109580:safehaven-alerts --protocol email --notification-endpoint <TEAM_EMAIL> --region us-east-1 --profile <ADMIN_PROFILE>`, click "Confirm subscription" in the email, then `aws sns list-subscriptions-by-topic --topic-arn arn:aws:sns:us-east-1:397759109580:safehaven-alerts --region us-east-1 --profile <ADMIN_PROFILE>` shows a real ARN (not `PendingConfirmation`).
- [ ] **`securityEmail` set** to `<TEAM_EMAIL>` in `config/detection.json` (display and logging only; the security email goes to the confirmed SNS subscriptions).
- [ ] **$20 budget alert created** (needs `<TEAM_EMAIL>`). This is not in any script yet. Save the two files below, then run the command (Budgets is a global service; use an admin profile):

```powershell
$budget = '{"BudgetName":"safehaven-20-usd","BudgetType":"COST","TimeUnit":"MONTHLY","BudgetLimit":{"Amount":"20","Unit":"USD"}}'
$notes  = '[{"Notification":{"NotificationType":"ACTUAL","ComparisonOperator":"GREATER_THAN","Threshold":50,"ThresholdType":"PERCENTAGE"},"Subscribers":[{"SubscriptionType":"EMAIL","Address":"<TEAM_EMAIL>"}]},{"Notification":{"NotificationType":"ACTUAL","ComparisonOperator":"GREATER_THAN","Threshold":100,"ThresholdType":"PERCENTAGE"},"Subscribers":[{"SubscriptionType":"EMAIL","Address":"<TEAM_EMAIL>"}]}]'
$b = Join-Path $env:TEMP 'budget.json'; $n = Join-Path $env:TEMP 'budget-notes.json'
[IO.File]::WriteAllText($b, $budget, (New-Object Text.UTF8Encoding($false)))
[IO.File]::WriteAllText($n, $notes,  (New-Object Text.UTF8Encoding($false)))
aws budgets create-budget --account-id 397759109580 --budget "file://$b" --notifications-with-subscribers "file://$n" --profile <ADMIN_PROFILE>
aws budgets describe-budgets --account-id 397759109580 --profile <ADMIN_PROFILE>
```

## B. Footage

- [ ] **Footage chosen or shot** against the checklist in `demo/README.md`. You have the right to show it. Bystanders are real people; consider telling them.
- [ ] **Saved as `footage\demo.mp4`** (H.264, 720p or 1080p, 2 to 3 minutes).
- [ ] **`powershell -File scripts\check-footage.ps1 -Path footage\demo.mp4` run.** Exit code 0, every WARN read and either fixed or accepted. People are present in most sampled frames and the known person's face reaches 40 px for at least part of the clip.
- [ ] **`video.path` set** to `footage/demo.mp4` in `config/detection.json`.
- [ ] **You wrote the three inputs**: a description that matches the known person (`DEMO_CASE1_DESCRIPTION`), one that matches nobody (`DEMO_CASE2_DESCRIPTION`), and a face photo of the known person (`DEMO_CASE1_PHOTO`, optional).

## C. Local dry run (cheap, before any deploy)

- [ ] `cd backend; npm run typecheck; npm run lint; npm run test:unit` pass.
- [ ] `cd frontend; npm run lint; npm run build` pass.
- [ ] Backend and worker started locally (`demo/README.md`, "Exact run order").
- [ ] `npx tsx --tsconfig ../demo/tsconfig.json ../demo/run-demo.ts --cleanup-selftest` passes.
- [ ] **Demo suite passes locally** (`demo/run-demo.ts`): no FAIL and no BLOCKED. The table shows Case 1 PASS, Case 2 PASS, Case 3 PASS (or SKIP if no photo), and every Confirmation row PASS (Parent email SKIP only if you did not set `DEMO_PARENT_EMAIL`).
- [ ] If Case 1 or 3 fails to alert, tuned `matchThreshold`, the description or the footage with the table in `demo/README.md`, and re-ran.

## D. Deploy (Docker Desktop is not installed on the dev machine yet)

Prerequisites: Docker Desktop running, an admin-capable CLI profile (the `safehaven` dev profile is too narrow), `config/aws.json` has the Cognito ids. Commands are the order in `deploy/README.md`:

- [ ] **Docker installed and running** (`docker version`).
- [ ] Footage is in `footage\` before the image is built (the Dockerfile copies it; `video.path` is relative to `/app`).
- [ ] `powershell -File deploy\create-ecr-and-push.ps1 -Profile <ADMIN_PROFILE>` pushed the image.
- [ ] `powershell -File deploy\create-fargate-service.ps1 -Profile <ADMIN_PROFILE>` printed an `https://` API URL (saved as `deploy.apiUrl`).
- [ ] `powershell -File deploy\create-amplify-app.ps1 -Profile <ADMIN_PROFILE>` printed the Amplify URL (saved as `deploy.amplifyUrl`).
- [ ] `powershell -File deploy\create-fargate-service.ps1 -Profile <ADMIN_PROFILE>` **again**, so the backend's `CORS_ORIGINS` includes the Amplify URL.
- [ ] `powershell -File scripts\smoke-test-deployed.ps1 -Profile <ADMIN_PROFILE>` all PASS (this includes the CORS check).
- [ ] Container logs show the worker started and opened the footage: `aws logs tail /ecs/safehaven-backend --since 10m --profile <ADMIN_PROFILE>`.
- [ ] Open `<AMPLIFY_URL>/console`, sign in, create a Case at `<AMPLIFY_URL>/report` once by hand.

## E. Privacy hardening on the deployed stack

- [ ] **S3 bucket CORS restricted** to `<AMPLIFY_URL>` and `http://localhost:5173` (the `put-bucket-cors` command in `deploy/README.md`, "Restrict CORS and origins afterwards"). It is `*` today.
- [ ] **`powershell -File scripts\verify-privacy.ps1 -Profile <ADMIN_PROFILE> -AmplifyDomain <AMPLIFY_URL>`** exits 0 with no FAIL.
- [ ] **`CORS_ORIGINS` on the backend** lists `<AMPLIFY_URL>` (set by the second `create-fargate-service.ps1` run; confirm with `aws ecs describe-express-gateway-service --service-arn <deploy.ecsServiceArn> --profile <ADMIN_PROFILE>`).
- [ ] Photos upload from the deployed report page (the browser PUT to S3 succeeds, which proves the bucket CORS).

## F. Acceptance run against the deployed URLs

- [ ] Set `DEMO_API_URL` to `deploy.apiUrl` and the `DEMO_CASE*` variables, then run the suite (`demo/README.md`, "Against the deployed stack").
- [ ] **Result is all PASS** (no FAIL, no BLOCKED). Save the printed table (copy it into `WRITEUP.md`, "Verification status").
- [ ] The suite's cleanup removed its own data. Check the console shows no stray open Cases.

## G. Record

- [ ] Read `demo/DEMO-SCRIPT.md` and do a dry run with a stopwatch. 3:00 maximum.
- [ ] Case 2 is open and has run the full window before you record shot 7.
- [ ] Record at 1080p with audible system audio (the Hindi announcement) and narration.
- [ ] The video shows who it is for in the first 15 seconds, every AWS service by name, and where each appears.
- [ ] Nothing secret is on screen (no password, access key, session token, `.secrets\` file, personal email you do not want public).
- [ ] Anything sped up or cut has a caption.
- [ ] Video length is 3:00 or less (check the exported file, not the timeline).
- [ ] Uploaded where the submission form needs it (public or unlisted link that works while logged out).

## H. Repo and writeup

- [ ] **The workspace is not a git repository yet** (`git status` fails). Create the repository, make sure `.gitignore` is respected (`.secrets/`, `footage/*`, `node_modules/`, `worker/tmp/`), and push. Run `git status` and look for any file that holds a secret before the first push.
- [ ] No access keys anywhere: search the tree for `AKIA`, `aws_secret_access_key` and the coordinator password.
- [ ] Decide whether `config/aws.json` (account id, bucket name, Cognito pool ids; non-secret) may be public.
- [ ] `WRITEUP.md`: every **[TEAM]** marker is completed or removed, including "Built during the event", footage source and licence, deployed URLs, and the verification results you actually have.
- [ ] `README.md` status section matches reality (Bedrock and Transcribe lines updated once access is granted).
- [ ] Footage licence and attribution stated; OpenStreetMap attribution kept on maps.
- [ ] Decide what to do with the running stack after submission. Fargate plus the load balancer is about 2 USD a day (`deploy/README.md`, "Cost notes"). Keep it up while judges may click a link, then tear it down with the commands in `deploy/README.md`, "Rollback".

## I. Submit

- [ ] **Submit before Sunday 20 December, midnight IST.** Aim for the afternoon: forms break and links need checking.
- [ ] Repo link, writeup (`WRITEUP.md`) and demo video link all open in a logged-out browser window.
- [ ] **Student verification on AWS Builder Center for every team member** is done.
- [ ] **Fast-track eligibility reminder:** the Amazon fast-track interview path applies to students graduating in 2027 or 2028. Check who on the team qualifies and that their details are right.
