# 03: Early deploy to Amplify and Fargate

**What to build:** The walking skeleton running in the cloud, not just locally. The React frontend is hosted on Amplify. The backend (API, and later the simulator and worker) runs as one container on ECS Fargate, reached over HTTPS from the frontend. This is done early so deployment problems appear on day 1. See ADR 0001.

**Blocked by:** 02: Walking skeleton, typed Case to Portfolio

**Status:** ready-for-agent

- [ ] The frontend is reachable at an Amplify URL and talks to the backend over HTTPS with no mixed-content errors
- [ ] Creating a **Case** from the hosted page appears in the hosted console after Cognito login
- [ ] The container runs under the dedicated IAM role, not root credentials
- [ ] Redeploying the backend does not lose any **Case** (data is in DynamoDB)
- [ ] The deployment steps are written down so they can be repeated
