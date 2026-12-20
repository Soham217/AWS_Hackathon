# ── Recognition API — CPU-only ArcFace face recognition ──────────────────
# Base: slim Python 3.11, no GPU required.
# The InsightFace model (~95 MB) is downloaded once at build time and baked
# into the image so cold-start is instant.

FROM python:3.11-slim

# System libs needed by OpenCV and InsightFace
RUN apt-get update && apt-get install -y --no-install-recommends \
        libgl1 \
        libglib2.0-0 \
        libgomp1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install Python dependencies first (layer cache)
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Pre-download the InsightFace model so the container starts instantly.
# buffalo_sc = lightweight detector (det_500m) + MobileNet ArcFace (w600k_mbf)
# Total ~95 MB, runs comfortably on 1 vCPU with 512 MB RAM.
RUN python - <<'EOF'
import insightface
from insightface.app import FaceAnalysis
fa = FaceAnalysis(name="buffalo_sc", providers=["CPUExecutionProvider"])
fa.prepare(ctx_id=-1, det_size=(320, 320))
print("Model downloaded and ready.")
EOF

# Copy application code
COPY app/ ./app/

EXPOSE 8000

# Non-root user for security
RUN useradd -m -u 1000 appuser && chown -R appuser /app /root/.insightface 2>/dev/null || true
USER appuser

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "2"]
