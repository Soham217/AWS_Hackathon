"""IoU tracker: links person boxes across consecutive frames into Sightings.

A track id is the Sighting id for every Case (the same person is the same Sighting for each open Case).
Boxes are Rekognition-style normalised ``(left, top, width, height)`` in 0..1.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field

Box = tuple[float, float, float, float]  # left, top, width, height (normalised)


def iou(a: Box, b: Box) -> float:
    ax2, ay2 = a[0] + a[2], a[1] + a[3]
    bx2, by2 = b[0] + b[2], b[1] + b[3]
    iw = max(0.0, min(ax2, bx2) - max(a[0], b[0]))
    ih = max(0.0, min(ay2, by2) - max(a[1], b[1]))
    inter = iw * ih
    union = a[2] * a[3] + b[2] * b[3] - inter
    return inter / union if union > 0 else 0.0


@dataclass
class Track:
    sighting_id: str
    box: Box
    first_seen: float  # loop clock seconds
    last_seen: float
    hits: int = 1
    extra: dict[str, object] = field(default_factory=dict)


class IouTracker:
    """Greedy highest-IoU-first assignment. Unmatched boxes start new tracks; tracks unseen for more than
    ``max_gap_seconds`` of loop time expire. ``reset()`` drops everything (used when the video wraps,
    because the scene jumps)."""

    def __init__(self, iou_threshold: float, max_gap_seconds: float, id_factory=None) -> None:
        self.iou_threshold = iou_threshold
        self.max_gap_seconds = max_gap_seconds
        self._new_id = id_factory or (lambda: uuid.uuid4().hex[:12])
        self.tracks: dict[str, Track] = {}

    def reset(self) -> list[str]:
        gone = list(self.tracks)
        self.tracks.clear()
        return gone

    def update(self, boxes: list[Box], loop_time: float) -> tuple[list[tuple[Track, int]], list[str]]:
        """Returns ``([(track, box_index), ...], expired_sighting_ids)`` for this frame."""
        pairs = sorted(
            ((iou(t.box, b), tid, bi) for tid, t in self.tracks.items() for bi, b in enumerate(boxes)),
            reverse=True,
        )
        used_tracks: set[str] = set()
        used_boxes: set[int] = set()
        matched: list[tuple[Track, int]] = []
        for score, tid, bi in pairs:
            if score < self.iou_threshold:
                break
            if tid in used_tracks or bi in used_boxes:
                continue
            used_tracks.add(tid)
            used_boxes.add(bi)
            track = self.tracks[tid]
            track.box = boxes[bi]
            track.last_seen = loop_time
            track.hits += 1
            matched.append((track, bi))
        for bi, box in enumerate(boxes):
            if bi in used_boxes:
                continue
            track = Track(self._new_id(), box, loop_time, loop_time)
            self.tracks[track.sighting_id] = track
            matched.append((track, bi))
        expired = [tid for tid, t in self.tracks.items() if loop_time - t.last_seen > self.max_gap_seconds]
        for tid in expired:
            del self.tracks[tid]
        return matched, expired
