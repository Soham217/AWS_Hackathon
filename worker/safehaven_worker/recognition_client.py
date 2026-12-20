"""
Client for the SafeHaven Recognition API (self-hosted ArcFace).

When RECOGNITION_API_URL is set, this replaces Rekognition SearchFacesByImage
for face similarity scoring.  Rekognition DetectFaces is still used for the
quality gate (the Recognition API does that internally and returns face_found).

API contract
------------
POST /enroll   multipart "image" → {"embedding": [...512], "face_found": bool}
POST /match    JSON {"reference_embedding": [...], "candidate_image_b64": str}
               → {"similarity": float 0-100, "face_found": bool, "message": str}
"""

from __future__ import annotations

import base64
import json
import os
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

from . import logging_util as lg

_TIMEOUT = 10.0   # seconds per HTTP call


def _base_url() -> str | None:
    url = os.environ.get("RECOGNITION_API_URL", "").rstrip("/")
    return url if url else None


def _post_json(url: str, payload: dict[str, Any]) -> dict[str, Any]:
    data = json.dumps(payload).encode()
    req = urllib.request.Request(url, data=data, headers={"Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(req, timeout=_TIMEOUT) as resp:
        return json.loads(resp.read())


def _post_multipart(url: str, field: str, filename: str, data: bytes, mime: str = "image/jpeg") -> dict[str, Any]:
    boundary = b"----safehaven_boundary"
    body = (
        b"--" + boundary + b"\r\n"
        b'Content-Disposition: form-data; name="' + field.encode() + b'"; filename="' + filename.encode() + b'"\r\n'
        b"Content-Type: " + mime.encode() + b"\r\n\r\n"
        + data + b"\r\n"
        b"--" + boundary + b"--\r\n"
    )
    req = urllib.request.Request(
        url, data=body,
        headers={"Content-Type": f"multipart/form-data; boundary={boundary.decode()}"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=_TIMEOUT) as resp:
        return json.loads(resp.read())


def enroll(image_jpeg: bytes) -> list[float] | None:
    """
    Send a reference photo to /enroll, return the 512-dim embedding or None on failure.
    """
    base = _base_url()
    if not base:
        return None
    try:
        res = _post_multipart(f"{base}/enroll", "image", "reference.jpg", image_jpeg)
        if not res.get("face_found") or not res.get("embedding"):
            lg.warn("recognition /enroll: no face found", message=res.get("message", ""))
            return None
        return res["embedding"]
    except (urllib.error.URLError, OSError, json.JSONDecodeError) as err:
        lg.error("recognition /enroll failed", error=str(err))
        return None


def match(reference_embedding: list[float], candidate_jpeg: bytes) -> float | None:
    """
    Compare a stored embedding against a candidate crop.
    Returns similarity 0–100, or None when the API is unreachable or no face is found.
    """
    base = _base_url()
    if not base:
        return None
    try:
        b64 = base64.b64encode(candidate_jpeg).decode()
        res = _post_json(f"{base}/match", {
            "reference_embedding": reference_embedding,
            "candidate_image_b64": b64,
        })
        if not res.get("face_found"):
            lg.debug("recognition /match: no face in candidate", message=res.get("message", ""))
            return None
        return float(res["similarity"])
    except (urllib.error.URLError, OSError, json.JSONDecodeError, KeyError) as err:
        lg.error("recognition /match failed", error=str(err))
        return None


def is_configured() -> bool:
    """True when RECOGNITION_API_URL is set: the face signal then uses only this API."""
    return _base_url() is not None


def is_available() -> bool:
    """True when RECOGNITION_API_URL is configured and the /health endpoint responds."""
    base = _base_url()
    if not base:
        return False
    try:
        with urllib.request.urlopen(f"{base}/health", timeout=3.0) as resp:
            body = json.loads(resp.read())
            return body.get("status") == "ok"
    except Exception:
        return False
