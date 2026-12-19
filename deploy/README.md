# Deploying SafeHaven Aerial (ticket 03)

Frontend on **Amplify Hosting**, backend (API, later the Drone simulator and Python worker) as **one container on ECS Fargate** using **ECS Express Mode**. Express Mode provisions the load balancer and gives an HTTPS URL (`https://<id>.ecs.<region>.on.aws`) with no custom domain, which is the simplest way to avoid mixed content. See ADR 0001.

Nothing here has been run yet. Everything below is prepared and untested against AWS.

## Files

| File | Purpose |
| --- | --- |
| `deploy/Dockerfile`, `deploy/entrypoint.sh`, `/.dockerignore` | Multi-stage image (Node 22, Python 3 venv, ffmpeg). Non-root `node` user, HEALTHCHECK on `/api/health`. `entrypoint.sh` runs the API, and also `python3 -m safehaven_worker` when `worker/safehaven_worker/__main__.py` exists (restarted with backoff). Installs `worker/requirements.txt` if present. Build context is the repo root. |
| `deploy/create-ecr-and-push.ps1` | Creates ECR repo `safehaven-backend`, builds and pushes the image. |
| `deploy/create-fargate-service.ps1` | Creates or updates the Express Mode service. Task role is `safehaven-app-task`. |
| `deploy/create-amplify-app.ps1` | Creates the Amplify app, builds the frontend locally and uploads it (manual deployment, no Git needed). |
| `deploy/amplify.yml` | Build spec for a Git-connected Amplify app (monorepo, app root `frontend`). Optional alternative. |
| `scripts/smoke-test-deployed.ps1` | Checks the deployed stack. |

All scripts are idempotent, take `-Region`, `-Profile` and other parameters (see the header of each), and write non-secret results to `config/aws.json` under `deploy` (`imageUri`, `ecsCluster`, `ecsServiceArn`, `apiUrl`, `amplifyAppId`, `amplifyUrl`).

## Prerequisites

- Docker Desktop running (the image is built for `linux/amd64`).
- AWS CLI v2 signed in to account `397759109580` with an admin-capable identity (the scripts stop if the account differs from `config/aws.json`). The `safehaven` dev profile is too narrow. Pass `-Profile <name>` or use the default profile.
- Node 20+ and `npm` (the Amplify script builds the frontend locally).
- Cognito already set up (`scripts\setup-cognito.ps1`), so `config/aws.json` has `cognito.userPoolId` and `clientId`.

### AWS permissions the deploy needs

- ECR: `CreateRepository`, `DescribeRepositories`, `PutLifecyclePolicy`, `GetAuthorizationToken`, `InitiateLayerUpload` and push actions.
- ECS: `CreateCluster`, `DescribeClusters`, `CreateExpressGatewayService`, `UpdateExpressGatewayService`, `DescribeExpressGatewayService`, plus the permissions Express Mode needs to create its resources.
- IAM: `GetRole`, `CreateRole`, `AttachRolePolicy`, and `PassRole` for `safehaven-app-task`, `safehaven-ecs-execution`, `safehaven-ecs-infrastructure`.
- CloudWatch Logs: `CreateLogGroup`, `PutRetentionPolicy`, `DescribeLogGroups`.
- Amplify: `CreateApp`, `UpdateApp`, `ListApps`, `CreateBranch`, `GetBranch`, `CreateDeployment`, `StartDeployment`, `GetJob`.
- `sts:GetCallerIdentity`. Admin or PowerUser plus IAM role creation covers all of it.

## Order of commands

```powershell
# 1. Image
powershell -File deploy\create-ecr-and-push.ps1
# 2. Backend (HTTPS URL printed and saved as deploy.apiUrl). CORS allows only localhost for now.
powershell -File deploy\create-fargate-service.ps1
# 3. Frontend (uses deploy.apiUrl, saves deploy.amplifyUrl)
powershell -File deploy\create-amplify-app.ps1
# 4. Let the backend accept the Amplify origin (re-run; it reads deploy.amplifyUrl and rolls a new revision)
powershell -File deploy\create-fargate-service.ps1
# 5. Verify
powershell -File scripts\smoke-test-deployed.ps1
```

Then open the Amplify URL, sign in at `/console` (password in `.secrets\coordinator-password.txt`) and create a Case at `/report`. Note: Case creation needs Bedrock access, which is blocked at account level until granted (see README status).

## How the ticket criteria are met

- HTTPS, no mixed content: the API URL is `https://` and `create-amplify-app.ps1` refuses a non-HTTPS API URL.
- Container identity: the service sets `taskRoleArn` to `safehaven-app-task`. No keys exist in the image or env. Verify with CloudWatch logs or `aws ecs describe-express-gateway-service`.
- Redeploys keep Cases: data is in DynamoDB. Check by creating a Case, re-running step 2 with a new image, and listing Cases.

## Secrets

Nothing secret is baked into the image or Amplify. Amplify env vars are `VITE_API_BASE_URL`, `VITE_COGNITO_USER_POOL_ID`, `VITE_COGNITO_CLIENT_ID` (public values). `config/aws.json` is copied into the image and holds only ARNs and ids. The coordinator password never leaves `.secrets\`.

## Redeploy backend

```powershell
powershell -File deploy\create-ecr-and-push.ps1      # new timestamp tag
powershell -File deploy\create-fargate-service.ps1   # picks up deploy.imageUri, rolling update
```

The service runs exactly one task (min = max = 1) because the simulator keeps drone state in memory. A rolling update briefly runs two tasks, so expect simulator state to reset.

## Rollback

- Backend: run `create-fargate-service.ps1 -ImageUri <previous image uri>`. List tags with `aws ecr list-images --repository-name safehaven-backend`. The lifecycle policy keeps the last 10.
- Frontend: re-run `create-amplify-app.ps1` from the previous commit, or redeploy an older build in the Amplify console (Hosting > deployments).
- Tear down everything: `aws ecs delete-express-gateway-service --service-arn <deploy.ecsServiceArn>`, `aws amplify delete-app --app-id <deploy.amplifyAppId>`, `aws ecr delete-repository --repository-name safehaven-backend --force`, `aws logs delete-log-group --log-group-name /ecs/safehaven-backend`, then optionally delete the cluster and the two `safehaven-ecs-*` roles. Do the first command before deleting the roles.

## Restrict CORS and origins afterwards

1. **Backend CORS**: step 4 does this. The allow-list is the `CORS_ORIGINS` env var (comma-separated). Add more origins with `create-fargate-service.ps1 -CorsOrigins 'http://localhost:5173,https://main.dxxxx.amplifyapp.com'`.
2. **S3 bucket CORS** (currently `AllowedOrigins: ["*"]` from ticket 01). Once the Amplify URL is known:
   ```powershell
   $cors = '{"CORSRules":[{"AllowedHeaders":["*"],"AllowedMethods":["GET","PUT","POST"],"AllowedOrigins":["https://main.dxxxx.amplifyapp.com","http://localhost:5173"],"ExposeHeaders":["ETag"],"MaxAgeSeconds":3000}]}'
   $f = Join-Path $env:TEMP 's3cors.json'; [IO.File]::WriteAllText($f, $cors, (New-Object Text.UTF8Encoding($false)))
   aws s3api put-bucket-cors --bucket safehaven-data-397759109580 --cors-configuration "file://$f"
   ```
3. **Cognito app client**: the frontend signs in with `amazon-cognito-identity-js` (SRP, direct API calls), not the hosted UI, so no callback or logout URLs are needed. They become necessary only if the hosted UI or OAuth is added later (`aws cognito-idp update-user-pool-client ... --callback-urls ... --logout-urls ...`, which replaces the whole client config, so pass every existing setting).

## Cost notes (rough, us-east-1, verify in the pricing pages)

- Fargate 1 vCPU / 2 GB running 24/7: about 1 vCPU x $0.04048/h + 2 GB x $0.004445/h, roughly $1.3/day (about $38/month). Stop it when not demoing: `create-fargate-service.ps1` can not scale to 0 (min 1), so delete the service or run `aws ecs update-express-gateway-service --scaling-target minTaskCount=0,maxTaskCount=0` if supported.
- Express Mode load balancer (ALB): about $0.6/day. Express Mode may share one ALB across services.
- Public IPv4 addresses, CloudWatch Logs (7-day retention), ECR storage: cents per day.
- Amplify Hosting: the free tier covers a hackathon.

## Known unknowns (verify on first deploy)

- Express Mode output shape: the script reads `activeConfigurations[].ingressPaths[].endpoint`. If the field differs, run `aws ecs describe-express-gateway-service --service-arn <arn>` and copy the URL into `deploy.apiUrl`.
- Express Mode puts tasks in default VPC subnets with public IPs. The `safehaven-app-task` role needs the policy it already has for DynamoDB, S3, Bedrock, etc.
- The worker entry point is assumed to be `python -m safehaven_worker` (ticket 06). Adjust `entrypoint.sh` if it differs.
