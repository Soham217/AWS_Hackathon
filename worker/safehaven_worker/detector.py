"""Person detection with Rekognition DetectLabels."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from .resilience import CallLimiter, call_with_retry
from .tracker import Box


def person_boxes_from_response(response: dict[str, Any], min_confidence: float) -> list[Box]:
    """Normalised ``(left, top, width, height)`` of every Person instance at or above ``min_confidence``."""
    boxes: list[Box] = []
    for label in response.get("Labels", []):
        if label.get("Name") != "Person":
            continue
        for inst in label.get("Instances", []):
            bb = inst.get("BoundingBox")
            if bb is None or float(inst.get("Confidence", 0)) < min_confidence:
                continue
            boxes.append((float(bb["Left"]), float(bb["Top"]), float(bb["Width"]), float(bb["Height"])))
    return boxes


class PersonDetector:
    def __init__(self, rekognition: Any, limiter: CallLimiter, min_confidence: float, max_retries: int,
                 sleep: Callable[[float], None]) -> None:
        self._rek = rekognition
        self._limiter = limiter
        self._min_confidence = min_confidence
        self._max_retries = max_retries
        self._sleep = sleep

    def detect(self, jpeg: bytes) -> list[Box]:
        """One DetectLabels call (bounded retries on throttling). Raises CallBudgetExceeded when capped."""
        response = call_with_retry(
            lambda: self._rek.detect_labels(
                Image={"Bytes": jpeg},
                Features=["GENERAL_LABELS"],
                MinConfidence=self._min_confidence,
            ),
            self._limiter,
            self._max_retries,
            self._sleep,
            what="rekognition.DetectLabels",
        )
        return person_boxes_from_response(response, self._min_confidence)
