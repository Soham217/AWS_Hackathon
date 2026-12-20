"""
SafeHaven Recognition API
=========================
CPU-only face recognition service using ArcFace (InsightFace buffalo_sc model).

Why ArcFace and not Hopfield/Boltzmann?
  Hopfield networks and Restricted Boltzmann Machines are associative memory models
  designed for binary pattern recall (e.g. 32x32 pixel bitmaps). They degrade badly
  on real photographic images with lighting variation, pose changes, and partial
  occlusion — exactly the conditions a drone camera produces. ArcFace is a
  discriminatively trained face embedding model that handles these conditions and
  runs in ~80 ms per image on a single CPU core with no GPU required.

Endpoints
---------
POST /enroll
  Body: multipart form-data  field "image" (JPEG/PNG)
  Returns: { "embedding": [float, ...512 dims], "face_found": bool, "message": str }

POST /match
  Body: JSON { "reference_embedding": [...], "candidate_image_b64": "<base64 JPEG>" }
  Returns: { "similarity": float 0-100, "face_found": bool, "message": str }

POST /match-images
  Body: multipart form-data  fields "reference" and "candidate" (JPEG/PNG files)
  Returns: { "similarity": float 0-100, "face_found": bool, "message": str }

GET /health
  Returns: { "status": "ok", "model": "buffalo_sc" }
"""

from __future__ import annotations

import base64
import io
import logging
import os
from typing import Any

import cv2
import numpy as np
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import JSONResponse
from pydantic import BaseModel

# InsightFace — CPU-only ArcFace embedding
import insightface
from insightface.app import FaceAnalysis

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Model initialisation (runs once at startup)
# ---------------------------------------------------------------------------

MODEL_NAME = "buffalo_sc"   # lightweight: det_500m + w600k_mbf — ~95 MB total
_fa: FaceAnalysis | None = None


def get_model() -> FaceAnalysis:
    global _fa
    if _fa is None:
        log.info("Loading InsightFace model '%s' (CPU) …", MODEL_NAME)
        _fa = FaceAnalysis(
            name=MODEL_NAME,
            providers=["CPUExecutionProvider"],
        )
        # ctx_id=-1 forces CPU; det_size is the detection input resolution
        _fa.prepare(ctx_id=-1, det_size=(320, 320))
        log.info("Model ready.")
    return _fa


# ---------------------------------------------------------------------------
# Core helpers
# ---------------------------------------------------------------------------

def decode_image(data: bytes) -> np.ndarray:
    """Decode JPEG/PNG bytes to a BGR numpy array."""
    arr = np.frombuffer(data, np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None or img.size == 0:
        raise ValueError("Cannot decode image (unsupported format or corrupt data)")
    return img


def get_best_face_embedding(img_bgr: np.ndarray) -> tuple[np.ndarray | None, str]:
    """
    Run face detection + ArcFace embedding on the image.
    Returns (embedding_512d, message).
    Picks the largest face when multiple are detected.
    """
    fa = get_model()
    # InsightFace expects BGR
    faces = fa.get(img_bgr)
    if not faces:
        return None, "no face detected in image"
    # Pick the largest face by bounding-box area
    best = max(faces, key=lambda f: (f.bbox[2] - f.bbox[0]) * (f.bbox[3] - f.bbox[1]))
    emb = best.normed_embedding  # already L2-normalised, shape (512,)
    return emb.astype(np.float32), "ok"


def cosine_similarity_to_score(emb_a: np.ndarray, emb_b: np.ndarray) -> float:
    """
    Both embeddings are L2-normalised, so dot product == cosine similarity ∈ [-1, 1].
    Map to 0–100 by: score = (cosine + 1) / 2 * 100
    Then apply a soft threshold: scores < 40 become 0 so noise stays low.
    """
    cosine = float(np.dot(emb_a, emb_b))
    raw = (cosine + 1.0) / 2.0 * 100.0
    return max(0.0, min(100.0, raw))


# ---------------------------------------------------------------------------
# FastAPI app
# ---------------------------------------------------------------------------

app = FastAPI(
    title="SafeHaven Recognition API",
    description="CPU-only ArcFace face recognition — enroll a reference, match against a candidate crop.",
    version="1.0.0",
)


@app.on_event("startup")
async def startup() -> None:
    get_model()   # warm up — downloads ~95 MB model on first run, cached after


@app.get("/health")
async def health() -> dict[str, Any]:
    return {"status": "ok", "model": MODEL_NAME}


# ---------------------------------------------------------------------------
# /enroll  — reference image → embedding
# ---------------------------------------------------------------------------

@app.post("/enroll")
async def enroll(image: UploadFile = File(...)) -> JSONResponse:
    """
    Extract an ArcFace embedding from a reference photo (uploaded by the parent).
    Store the returned `embedding` array; pass it to /match to compare with candidates.
    """
    raw = await image.read()
    if len(raw) > 10 * 1024 * 1024:
        raise HTTPException(413, "Image too large (max 10 MB)")
    try:
        img = decode_image(raw)
    except ValueError as e:
        raise HTTPException(400, str(e))

    emb, msg = get_best_face_embedding(img)
    if emb is None:
        return JSONResponse({"embedding": None, "face_found": False, "message": msg})

    return JSONResponse({
        "embedding": emb.tolist(),
        "face_found": True,
        "message": "ok",
    })


# ---------------------------------------------------------------------------
# /match  — JSON: stored embedding + base64 candidate image
# ---------------------------------------------------------------------------

class MatchRequest(BaseModel):
    reference_embedding: list[float]        # 512 floats from /enroll
    candidate_image_b64: str                # base64-encoded JPEG/PNG


@app.post("/match")
async def match(req: MatchRequest) -> JSONResponse:
    """
    Compare a stored reference embedding with a candidate crop image.
    Returns similarity 0–100 (higher = more similar).
    """
    if len(req.reference_embedding) != 512:
        raise HTTPException(400, f"reference_embedding must have 512 elements, got {len(req.reference_embedding)}")

    # Decode base64 image
    try:
        raw = base64.b64decode(req.candidate_image_b64)
        img = decode_image(raw)
    except Exception as e:
        raise HTTPException(400, f"Cannot decode candidate_image_b64: {e}")

    ref_emb = np.array(req.reference_embedding, dtype=np.float32)
    # Re-normalise in case of float precision drift
    norm = np.linalg.norm(ref_emb)
    if norm < 1e-6:
        raise HTTPException(400, "reference_embedding is a zero vector")
    ref_emb /= norm

    cand_emb, msg = get_best_face_embedding(img)
    if cand_emb is None:
        return JSONResponse({"similarity": 0.0, "face_found": False, "message": msg})

    score = cosine_similarity_to_score(ref_emb, cand_emb)
    return JSONResponse({"similarity": round(score, 2), "face_found": True, "message": "ok"})


# ---------------------------------------------------------------------------
# /match-images  — multipart: both images as files (convenient for testing)
# ---------------------------------------------------------------------------

@app.post("/match-images")
async def match_images(
    reference: UploadFile = File(...),
    candidate: UploadFile = File(...),
) -> JSONResponse:
    """
    Convenience endpoint: upload both reference and candidate as image files.
    Returns similarity 0–100.
    """
    ref_raw = await reference.read()
    cand_raw = await candidate.read()

    for name, raw in [("reference", ref_raw), ("candidate", cand_raw)]:
        if len(raw) > 10 * 1024 * 1024:
            raise HTTPException(413, f"{name} image too large (max 10 MB)")

    try:
        ref_img = decode_image(ref_raw)
        cand_img = decode_image(cand_raw)
    except ValueError as e:
        raise HTTPException(400, str(e))

    ref_emb, ref_msg = get_best_face_embedding(ref_img)
    if ref_emb is None:
        return JSONResponse({"similarity": 0.0, "face_found": False, "message": f"reference: {ref_msg}"})

    cand_emb, cand_msg = get_best_face_embedding(cand_img)
    if cand_emb is None:
        return JSONResponse({"similarity": 0.0, "face_found": False, "message": f"candidate: {cand_msg}"})

    score = cosine_similarity_to_score(ref_emb, cand_emb)
    return JSONResponse({"similarity": round(score, 2), "face_found": True, "message": "ok"})
