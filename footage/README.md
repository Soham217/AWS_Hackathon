# Demo footage

Put the pre-recorded drone clip here (for example `footage/demo.mp4`), then set `video.path` in `config/detection.json` to `footage/demo.mp4`.

- The clip is **not committed** (`.gitignore`). Whether to publish it is the team's decision (it shows real people).
- It **is copied into the Docker image** (`deploy/Dockerfile`: `COPY footage ./footage`), so the Fargate worker plays the same file. Rebuild and redeploy the image after changing it (`deploy/README.md`).
- Check it first: `powershell -File scripts\check-footage.ps1 -Path footage\demo.mp4`. Requirements and a shooting checklist are in `demo/README.md`.
- Use H.264 MP4 at 1280x720 or 1920x1080, 2 to 3 minutes, no audio needed. Keep it under about 200 MB so the image stays small.
