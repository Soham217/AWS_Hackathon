# Demo footage

The drone footage is at `footage/footage-1.mp4` (8.7 MB, H.264 MP4).
`video.path` in `config/detection.json` already points to it.

- The clip is **not committed to git history** (`.gitignore` covers `footage/*.mp4`). The file must be present locally and in the Docker image.
- It **is copied into the Docker image** (`deploy/Dockerfile`: `COPY footage ./footage`), so the Fargate worker plays the same file. Rebuild and redeploy the image after changing it (`deploy/EC2-DEPLOY.md`).
- Check it first: `powershell -File scripts\check-footage.ps1 -Path footage\footage-1.mp4`. Requirements and a shooting checklist are in `demo/README.md`.
- Format: H.264 MP4, 720p or 1080p, no audio needed. Keep it under ~200 MB so the image stays small.
