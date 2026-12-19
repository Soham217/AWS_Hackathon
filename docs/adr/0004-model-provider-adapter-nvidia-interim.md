# Model provider adapter, NVIDIA as interim provider

Amazon Bedrock invoke is blocked on the project's AWS account ("Operation not allowed"), and the model is needed for three jobs: turning the **Parent**'s description into a **Portfolio**, scoring a **Candidate** crop against it (the description signal of the **Match Score**), and composing the Hindi announcement after a **Confirmation**. We put one narrow adapter in front of the model, implemented once in TypeScript (`backend/src/services/llm/`) and once in Python (`worker/safehaven_worker/llm/`) with the same semantics, and run on an NVIDIA-hosted model (OpenAI-compatible API) until Bedrock (Nova 2 Lite) works. `llm.provider` in `config/detection.json` selects the provider; switching back to Bedrock is that one line.

The adapter only transports (`generateStructured` returning parsed JSON, `generateText`). Callers keep strict validation (zod in the backend, `validate_score` in the worker), so an invalid or off-schema answer is never accepted and no value is ever invented. Errors carry the real provider error, sanitised (no keys, no request bodies, no image data). Retries are bounded, with backoff, on 429, 5xx and timeouts, and every attempt counts against the per-minute model call cap.

## Considered Options

- **Call NVIDIA directly from the callers, replace Bedrock code**: fastest, but the Bedrock code would be lost and switching back would mean a second rewrite in two languages.
- **A generic LLM library (LangChain, LiteLLM and similar)**: more providers than needed, a large dependency and supply-chain surface for a hackathon build, and Bedrock Converse image handling would still need our own glue.
- **Wait for the Bedrock hold to be lifted**: blocks all end-to-end testing of the model-dependent features, and the demo.
- **Mock the model**: rejected. Real calls only; nothing in the system substitutes model output.

## Consequences

- **Privacy trade-off.** With Bedrock the Portfolio text and the Candidate crops stay inside the project's own AWS account. With the NVIDIA provider they leave AWS for a third party's cloud. A crop can show a bystander, including a child. We send crops and Portfolio text only: never the Parent's email, photo keys or reference photos, and nothing at all unless a **Case** is open. We have not reviewed NVIDIA's retention or training terms for this API. This provider is for development and the hackathon demo with synthetic or consenting subjects, not for real families. Stated in `WRITEUP.md` and `config/README.md`.
- **The hackathon's AWS requirement is still met.** S3, KMS, Rekognition (person detection and the face signal), SNS, SES, Polly, Transcribe, Cognito, DynamoDB, Amplify, ECS on Fargate, ECR, CloudWatch and IAM all remain in use. Only the language and vision model moves.
- **Secrets.** The API key comes from the `NVIDIA_API_KEY` environment variable. For local development only, both adapters fall back to the gitignored `.secrets/nvidia.env`. In the deployed container (`NODE_ENV=production` or an ECS task) the file is never read, so the task definition must inject the variable from Secrets Manager or SSM.
- **A new dependency on an external service**: availability, rate limits and latency are NVIDIA's. The provider's image path has had outages ("content safety screening is temporarily unavailable"); those surface as real errors and, in the worker, the Candidate is skipped and logged.
- **Plan to switch back.** When Bedrock invoke is allowed: set `llm.provider` to `bedrock` (the `llm.bedrock` block already holds `us.amazon.nova-2-lite-v1:0`, region `us-east-1`), run `scripts\verify-llm.ps1` and `scripts\verify-aws.ps1`, re-run the model-dependent tests, and update the privacy note. The NVIDIA provider can stay as a configurable alternative or be removed.
- **Compatibility.** The old keys `bedrock.modelId`, `bedrock.temperature` and `worker.maxBedrockCallsPerMinute` still work as aliases of `llm.bedrock.modelId`, `llm.temperature` and `worker.maxModelCallsPerMinute`. A deprecated key that disagrees with its replacement fails at startup.
