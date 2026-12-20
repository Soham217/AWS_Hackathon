"""File spool between the edge (drone) process and the cloud worker.

The edge writes one JSON metadata file plus one JPEG crop per detected person; the cloud worker takes
them in capture order and acknowledges (deletes) them after scoring. A message becomes visible only when
its JSON file is complete: the JPEG is written first, the JSON last via an atomic replace, so a crash
never yields a half message. One writer (the drone) and one reader (the cloud worker) are assumed.

Messages carry no Case id on purpose: the edge does not know which child is missing. Case-specific
scoring, face search and alert writing all happen on the cloud side.
"""

from __future__ import annotations

import json
import os
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from . import logging_util as lg
from .tracker import Box

SPOOL_VERSION = 1


@dataclass(frozen=True)
class CropMessage:
    """One detected person sent from the edge: the crop plus where and when it was seen."""
    sighting_id: str
    captured_ms: int  # capture time, epoch milliseconds
    video_time: float  # seconds into the (looping) source
    loop_index: int  # how many times the source had wrapped
    box: Box  # normalised (left, top, width, height) in the full frame
    frame_size: tuple[int, int]  # (width, height) of the full frame in pixels, for the location estimate

    def to_json(self) -> str:
        return json.dumps({
            "version": SPOOL_VERSION,
            "sightingId": self.sighting_id,
            "capturedMs": self.captured_ms,
            "videoTime": self.video_time,
            "loopIndex": self.loop_index,
            "box": list(self.box),
            "frameWidth": self.frame_size[0],
            "frameHeight": self.frame_size[1],
        }, sort_keys=True)

    @classmethod
    def from_json(cls, text: str) -> CropMessage:
        """Strict parse: an off-schema message raises ValueError instead of being repaired."""
        data: Any = json.loads(text)
        if not isinstance(data, dict):
            raise ValueError("message must be a JSON object")
        if data.get("version") != SPOOL_VERSION:
            raise ValueError(f"unsupported message version: {data.get('version')!r}")
        box = data.get("box")
        if not isinstance(box, list) or len(box) != 4 or not all(isinstance(v, (int, float)) for v in box):
            raise ValueError("box must be a list of four numbers")
        width, height = data.get("frameWidth"), data.get("frameHeight")
        if not all(isinstance(v, int) and not isinstance(v, bool) and v > 0 for v in (width, height)):
            raise ValueError("frameWidth and frameHeight must be positive integers")
        sighting_id = data.get("sightingId")
        if not isinstance(sighting_id, str) or not sighting_id:
            raise ValueError("sightingId must be a non-empty string")
        captured_ms = data.get("capturedMs")
        if isinstance(captured_ms, bool) or not isinstance(captured_ms, int):
            raise ValueError("capturedMs must be an integer")
        video_time, loop_index = data.get("videoTime"), data.get("loopIndex")
        if not isinstance(video_time, (int, float)) or isinstance(video_time, bool):
            raise ValueError("videoTime must be a number")
        if isinstance(loop_index, bool) or not isinstance(loop_index, int):
            raise ValueError("loopIndex must be an integer")
        return cls(sighting_id, captured_ms, float(video_time), loop_index,
                   (float(box[0]), float(box[1]), float(box[2]), float(box[3])), (width, height))


@dataclass(frozen=True)
class SpoolItem:
    """A taken message and the spool name to acknowledge it with."""
    stem: str
    message: CropMessage
    crop_jpeg: bytes


class FileSpool:
    """Bounded FIFO on disk: ``<capturedMs>-<sightingId>-<random>.json`` plus the same stem as ``.jpg``.

    Names sort by capture time, so taking is capture-ordered even across process restarts. When the
    spool is full the oldest message is dropped (a live feed never blocks on a slow consumer).
    """

    def __init__(self, directory: Path, max_messages: int) -> None:
        if max_messages < 1:
            raise ValueError("max_messages must be at least 1")
        self._dir = Path(directory)
        self._max = max_messages

    @property
    def directory(self) -> Path:
        return self._dir

    def _stems(self) -> list[str]:
        if not self._dir.is_dir():
            return []
        return sorted(p.stem for p in self._dir.glob("*.json"))

    def _remove(self, stem: str) -> None:
        for suffix in (".json", ".jpg"):
            (self._dir / f"{stem}{suffix}").unlink(missing_ok=True)

    def count(self) -> int:
        return len(self._stems())

    def put(self, message: CropMessage, crop_jpeg: bytes) -> str:
        """Writes the crop, then the metadata atomically. Returns the message stem."""
        self._dir.mkdir(parents=True, exist_ok=True)
        stems = self._stems()
        while len(stems) >= self._max:
            oldest = stems.pop(0)
            lg.warn("edge spool full, dropping the oldest message", stem=oldest, maxMessages=self._max)
            self._remove(oldest)
        stem = f"{message.captured_ms:013d}-{message.sighting_id}-{uuid.uuid4().hex[:8]}"
        jpg = self._dir / f"{stem}.jpg"
        jpg.write_bytes(crop_jpeg)
        tmp = self._dir / f"{stem}.json.tmp"
        tmp.write_text(message.to_json(), encoding="utf-8")
        os.replace(tmp, self._dir / f"{stem}.json")
        return stem

    def take(self, limit: int) -> list[SpoolItem]:
        """Oldest messages first. Unreadable or incomplete messages are logged and removed."""
        items: list[SpoolItem] = []
        for stem in self._stems()[:limit]:
            meta = self._dir / f"{stem}.json"
            crop = self._dir / f"{stem}.jpg"
            try:
                message = CropMessage.from_json(meta.read_text(encoding="utf-8"))
                data = crop.read_bytes()
            except (OSError, ValueError) as err:
                lg.warn("dropping unreadable edge message", stem=stem, error=lg.describe_error(err))
                self._remove(stem)
                continue
            items.append(SpoolItem(stem, message, data))
        return items

    def ack(self, item: SpoolItem) -> None:
        """Marks a message as processed by deleting it."""
        self._remove(item.stem)
