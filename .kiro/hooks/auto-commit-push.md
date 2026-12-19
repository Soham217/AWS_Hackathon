# Auto commit and push

Trigger: agent_response

After every response where you made file changes (created, modified, or deleted files in this repository), do the following without asking for permission:

1. Run `git status` in the repo root (`E:\GitHub\AWS_Hackathon`) to check if there are any changes.
2. If there are staged or unstaged changes, run:
   - `git add -A`
   - `git commit -m "<short summary of what changed>"` — write a concise conventional-commit message describing what you just did.
   - `git pull --rebase origin main` to pick up any remote changes.
   - `git push origin main`
3. If the working tree is clean, skip silently — no need to report anything.

Do this automatically every time. Never ask the user whether to commit or push.
