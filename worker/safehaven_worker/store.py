"""DynamoDB writers for Sightings (safehaven-sightings) and Match Alerts (safehaven-match-alerts).

Item shapes are the contract for tickets 07 to 10; see worker/README.md.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any

from .scorer import Attribute
from .tracker import Box

RETENTION_SECONDS = 24 * 3600  # ADR 0002 ceiling, used when a Case has no expiresAt


def to_ddb(value: Any) -> Any:
    """DynamoDB takes Decimal, not float."""
    if isinstance(value, float):
        return Decimal(str(round(value, 4)))
    if isinstance(value, dict):
        return {k: to_ddb(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [to_ddb(v) for v in value]
    return value


def iso(ms: int) -> str:
    return datetime.fromtimestamp(ms / 1000, tz=timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def box_dict(box: Box) -> dict[str, float]:
    return {"left": box[0], "top": box[1], "width": box[2], "height": box[3]}


@dataclass
class FrameRecord:
    """One scored frame of a Sighting."""
    captured_at: str
    video_timestamp_seconds: float
    match_score: float
    description_score: float
    face_similarity: float | None
    face_used: bool
    passed: bool
    frame_key: str

    def to_item(self) -> dict[str, Any]:
        return {
            "capturedAt": self.captured_at,
            "videoTimestampSeconds": self.video_timestamp_seconds,
            "matchScore": self.match_score,
            "descriptionScore": self.description_score,
            "faceSimilarity": self.face_similarity,
            "faceUsed": self.face_used,
            "pass": self.passed,
            "frameKey": self.frame_key,
        }


@dataclass
class SightingState:
    """In-memory state of one Sighting for one Case (the DynamoDB item is rewritten from it)."""
    case_id: str
    sighting_id: str
    first_seen: str
    last_seen: str
    last_box: Box
    expires_at: int
    frames: list[FrameRecord] = field(default_factory=list)
    alert_id: str | None = None

    def scores(self) -> list[float]:
        return [f.match_score for f in self.frames]

    def to_item(self) -> dict[str, Any]:
        item: dict[str, Any] = {
            "caseId": self.case_id,
            "sightingId": self.sighting_id,
            "firstSeen": self.first_seen,
            "lastSeen": self.last_seen,
            "lastBox": box_dict(self.last_box),
            "frames": [f.to_item() for f in self.frames],
            "expiresAt": self.expires_at,
        }
        if self.alert_id:
            item["alertId"] = self.alert_id
        return to_ddb(item)


@dataclass(frozen=True)
class AlertDraft:
    case_id: str
    sighting_id: str
    match_score: float
    description_score: float
    face_similarity: float | None
    face_used: bool
    reasoning: str
    attributes: tuple[Attribute, ...]
    frame_key: str
    annotated_frame_key: str
    video_timestamp_seconds: float
    captured_at: str
    box: Box
    expires_at: int
    frame_size: tuple[int, int] | None = None  # (width, height) px of the analysed frame, for the location error


def _precise(value: float, places: int) -> Decimal:
    """Location values keep more digits than to_ddb does (4 decimals of latitude is about 11 m)."""
    return Decimal(str(round(value, places)))


def location_for_item(location: dict[str, Any]) -> dict[str, Any]:
    return {
        "lat": _precise(location["lat"], 7),
        "lng": _precise(location["lng"], 7),
        "errorRadiusMeters": _precise(location["errorRadiusMeters"], 2),
        "droneId": location["droneId"],
        "droneAltitudeMeters": _precise(location["droneAltitudeMeters"], 2),
        "estimatedAt": location["estimatedAt"],
    }


class Store:
    def __init__(self, dynamodb_resource: Any, sightings_table: str, alerts_table: str, locator: Any | None = None) -> None:
        self._sightings = dynamodb_resource.Table(sightings_table)
        self._alerts = dynamodb_resource.Table(alerts_table)
        self._locator = locator  # location DroneLocator (ticket 08); None means no estimate can be made

    @staticmethod
    def expiry_for(case_expires_at: int | None, now_s: int) -> int:
        cap = now_s + RETENTION_SECONDS
        return min(case_expires_at, cap) if case_expires_at else cap

    def put_sighting(self, state: SightingState) -> None:
        self._sightings.put_item(Item=state.to_item())

    def put_alert(self, draft: AlertDraft) -> str:
        """Writes a pending Match Alert and returns its alertId."""
        alert_id = uuid.uuid4().hex
        item = {
            "caseId": draft.case_id,
            "alertId": alert_id,
            "sightingId": draft.sighting_id,
            "matchScore": draft.match_score,
            "signals": {
                "descriptionScore": draft.description_score,
                "faceSimilarity": draft.face_similarity,
                "faceUsed": draft.face_used,
            },
            "reasoning": draft.reasoning,
            "attributes": [a.to_dict() for a in draft.attributes],
            "annotatedFrameKey": draft.annotated_frame_key,
            "frameKey": draft.frame_key,
            "videoTimestampSeconds": draft.video_timestamp_seconds,
            "box": box_dict(draft.box),
            "capturedAt": draft.captured_at,
            "createdAt": datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            "status": "pending",
            "expiresAt": draft.expires_at,
        }
        # Ticket 08: estimated ground location of the Candidate, or null plus the reason. Never invented.
        if self._locator is None:
            location, reason = None, "no location estimator configured"
        else:
            location, reason = self._locator.locate(draft.case_id, draft.captured_at, draft.box, draft.frame_size)
        if location is not None:
            item["location"] = location_for_item(location)
        else:
            item["location"] = None
            item["locationReason"] = reason
        self._alerts.put_item(Item=to_ddb(item), ConditionExpression="attribute_not_exists(alertId)")
        return alert_id
