# Match Score is a config-weighted blend of Rekognition and Nova scores

Rekognition returns a face similarity (`SearchFacesByImage` against a per-Case face collection built from the reference photos with `IndexFaces`; this replaced the originally planned `CompareFaces` so several reference photos work through one code path) and Bedrock Nova 2 Lite returns a description score. Our code blends them with weights from `config/detection.json` and compares the result to `matchThreshold`. When there is no reference photo or no usable face, the face signal is dropped and the description score alone decides. We chose this over letting the LLM output one fused score because the weights and threshold must be tunable from config, and an LLM is less reliable than Rekognition at identity matching.

## Considered Options

- **Bedrock fuses both signals into one score**: simpler code, but not tunable from config and not calibrated.
- **Bedrock also compares faces from the reference photo**: rejected, as the face signal would be less accurate and Rekognition must be wired in anyway.
