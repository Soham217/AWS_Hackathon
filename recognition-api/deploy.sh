#!/usr/bin/env bash
# ── Deploy Recognition API to an EC2 instance ────────────────────────────
# Usage:
#   chmod +x deploy.sh
#   ./deploy.sh <EC2_PUBLIC_IP> [KEY_FILE]
#
# Prerequisites on the EC2 instance (Amazon Linux 2023 or Ubuntu 22.04):
#   sudo yum install docker -y && sudo systemctl start docker   # Amazon Linux
#   OR
#   sudo apt install docker.io -y && sudo systemctl start docker  # Ubuntu
#
# The script builds the image locally (or on the EC2 box) and runs it on port 8000.
# If Docker BuildKit is not available on the remote box, we build locally and push.

set -euo pipefail

EC2_IP="${1:?Usage: ./deploy.sh <EC2_PUBLIC_IP> [KEY_FILE]}"
KEY="${2:-~/.ssh/id_rsa}"
IMAGE="safehaven-recognition:latest"
REMOTE="ec2-user@${EC2_IP}"

echo "==> Building Docker image locally…"
docker build -t "${IMAGE}" .

echo "==> Saving image to tar…"
docker save "${IMAGE}" | gzip > /tmp/recognition-image.tar.gz

echo "==> Uploading image to ${EC2_IP}…"
scp -i "${KEY}" -o StrictHostKeyChecking=no \
    /tmp/recognition-image.tar.gz \
    "${REMOTE}:/tmp/recognition-image.tar.gz"

echo "==> Loading and starting container on EC2…"
ssh -i "${KEY}" -o StrictHostKeyChecking=no "${REMOTE}" bash <<'REMOTE_SCRIPT'
set -euo pipefail
docker load < /tmp/recognition-image.tar.gz
docker stop safehaven-recognition 2>/dev/null || true
docker rm   safehaven-recognition 2>/dev/null || true
docker run -d \
    --name safehaven-recognition \
    --restart unless-stopped \
    -p 8000:8000 \
    safehaven-recognition:latest
echo "Container started. Health check:"
sleep 3
curl -sf http://localhost:8000/health && echo ""
REMOTE_SCRIPT

echo ""
echo "✅  Recognition API running at http://${EC2_IP}:8000"
echo "    Docs:   http://${EC2_IP}:8000/docs"
echo "    Health: http://${EC2_IP}:8000/health"
