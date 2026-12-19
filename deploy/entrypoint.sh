#!/bin/bash
# Supervisor: API is the main process (container exits if it exits). The worker, if present, is restarted with backoff.
# No credentials here: AWS access comes from the ECS task role.
set -u
cd /app/backend

node dist/server.js &
API_PID=$!
WORKER_LOOP_PID=""

if [ -f /app/worker/safehaven_worker/__main__.py ]; then
  (
    cd /app/worker
    delay=2
    while true; do
      echo "[entrypoint] starting worker"
      python3 -m safehaven_worker
      echo "[entrypoint] worker exited with $?, restarting in ${delay}s"
      sleep "$delay"
      [ "$delay" -lt 30 ] && delay=$((delay * 2))
    done
  ) &
  WORKER_LOOP_PID=$!
else
  echo "[entrypoint] no worker module found (worker/safehaven_worker/__main__.py), API only"
fi

# Optional local transcriber (default off). Needs /app/transcriber and its Python packages in the image, see transcriber/README.md.
# A second container or task is the recommended way; this switch is for single-container demos.
if [ "${TRANSCRIBER_ENABLED:-false}" = "true" ]; then
  if [ -f /app/transcriber/safehaven_transcriber/__main__.py ]; then
    (
      cd /app/transcriber
      delay=2
      while true; do
        echo "[entrypoint] starting transcriber"
        python3 -m safehaven_transcriber
        echo "[entrypoint] transcriber exited with $?, restarting in ${delay}s"
        sleep "$delay"
        [ "$delay" -lt 30 ] && delay=$((delay * 2))
      done
    ) &
  else
    echo "[entrypoint] TRANSCRIBER_ENABLED=true but /app/transcriber is not in the image, skipping"
  fi
fi
shutdown() {
  kill -TERM $(jobs -p) 2>/dev/null
  wait 2>/dev/null
  exit 0
}
trap shutdown TERM INT

wait "$API_PID"
code=$?
echo "[entrypoint] API exited with $code"
kill -TERM $(jobs -p) 2>/dev/null
exit "$code"
