"""S3 layout and uploads. The bucket's default KMS encryption applies; no per-object SSE settings.

Key layout (every object lives under its Case's prefix so Confirmation can delete the prefix):
  cases/<caseId>/frames/<ts>.jpg                      raw sampled frame
  cases/<caseId>/crops/<ts>-<sightingId>.jpg          Candidate crop sent to Bedrock
  cases/<caseId>/annotated/<ts>-<sightingId>.jpg      frame with the bounding box, used by Match Alerts
``<ts>`` is the capture time in epoch milliseconds, 13 digits.
"""

from __future__ import annotations

from typing import Any


def ts_part(captured_at_ms: int) -> str:
    return f"{captured_at_ms:013d}"


def frame_key(case_id: str, captured_at_ms: int) -> str:
    return f"cases/{case_id}/frames/{ts_part(captured_at_ms)}.jpg"


def crop_key(case_id: str, captured_at_ms: int, sighting_id: str) -> str:
    return f"cases/{case_id}/crops/{ts_part(captured_at_ms)}-{sighting_id}.jpg"


def annotated_key(case_id: str, captured_at_ms: int, sighting_id: str) -> str:
    return f"cases/{case_id}/annotated/{ts_part(captured_at_ms)}-{sighting_id}.jpg"


class FrameStore:
    def __init__(self, s3_client: Any, bucket: str) -> None:
        self._s3 = s3_client
        self._bucket = bucket

    def put_jpeg(self, key: str, data: bytes) -> None:
        self._s3.put_object(Bucket=self._bucket, Key=key, Body=data, ContentType="image/jpeg")
