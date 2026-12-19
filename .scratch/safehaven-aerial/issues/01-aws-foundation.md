# 01: AWS foundation

**What to build:** The AWS resources every later ticket needs, created and verified from the CLI. A dedicated least-privilege IAM role or user for the app (the account is currently signed in as root, and root credentials must not be used by the app). A KMS-encrypted private S3 bucket with a 24-hour expiry lifecycle rule. DynamoDB tables for cases, drones, sightings, match alerts and the audit log. An SNS topic with email subscriptions for the **Parent** flow and for security. A $20 AWS Budgets alert emailed to the team. A verified Bedrock invoke call to Nova 2 Lite, because listing a model does not prove access.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] The app runs under a dedicated IAM identity with only the permissions it needs (S3, DynamoDB, Rekognition, Bedrock, SNS, Polly, and Transcribe when available)
- [ ] The S3 bucket is private, encrypted with KMS, blocks public access, and expires objects after 24 hours
- [ ] DynamoDB tables exist for cases, drones, sightings, match alerts and the audit log
- [ ] An SNS topic exists and a test message reaches a subscribed email address
- [ ] A budget alert of 20 USD exists and emails the team
- [ ] A verification script calls S3, DynamoDB, Rekognition, Bedrock (Nova 2 Lite with an image and text), SNS and Polly (Hindi, voice Kajal) against the real services and reports pass or fail for each
- [ ] Resource names and the region (us-east-1) are recorded where later tickets can read them as configuration
