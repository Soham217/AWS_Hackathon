"""Looping video source and the frame sampler.

The footage plays in a loop at its native timeline. Playback position is a pure function of a monotonic
loop clock (``position = clock mod duration``), so the video "keeps looping" while idle without decoding
anything. Frames are decoded only when the sampler says a sample is due.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np


class VideoError(Exception):
    pass


class VideoSource:
    """Random-access reader over a pre-recorded file (OpenCV)."""

    def __init__(self, path: Path) -> None:
        self._cap = cv2.VideoCapture(str(path))
        if not self._cap.isOpened():
            raise VideoError(f"OpenCV cannot open video file: {path}")
        self.fps = float(self._cap.get(cv2.CAP_PROP_FPS))
        self.frame_count = int(self._cap.get(cv2.CAP_PROP_FRAME_COUNT))
        if not (self.fps > 0 and math.isfinite(self.fps)) or self.frame_count <= 0:
            self._cap.release()
            raise VideoError(f"Video has no usable fps/frame count (fps={self.fps}, frames={self.frame_count}): {path}")
        self.duration = self.frame_count / self.fps
        self.width = int(self._cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        self.height = int(self._cap.get(cv2.CAP_PROP_FRAME_HEIGHT))

    def frame_index_at(self, position_seconds: float) -> int:
        return min(self.frame_count - 1, max(0, int(position_seconds * self.fps + 1e-9)))

    def read_at(self, position_seconds: float) -> np.ndarray:
        """BGR frame displayed at ``position_seconds`` of the video's own timeline."""
        index = self.frame_index_at(position_seconds)
        current = int(self._cap.get(cv2.CAP_PROP_POS_FRAMES))
        if current != index:
            self._cap.set(cv2.CAP_PROP_POS_FRAMES, index)
        ok, frame = self._cap.read()
        if not ok or frame is None:
            raise VideoError(f"Cannot read frame {index} (t={position_seconds:.3f}s)")
        return frame

    def close(self) -> None:
        self._cap.release()


@dataclass(frozen=True)
class Sample:
    tick: int  # global tick number on the loop clock (loop_time = tick / analysis_fps)
    loop_time: float  # seconds on the monotonic loop clock, never wraps
    video_time: float  # seconds into the video (wraps at the duration)
    loop_index: int  # how many times the video has wrapped before this sample
    frame_index: int
    frame: np.ndarray


class FrameSampler:
    """Yields one frame per ``1 / analysis_fps`` seconds of the loop clock.

    Sample times are the grid ``k / fps`` on the loop clock. If processing falls behind, missed grid
    points are skipped (never queued), so the rate is a ceiling and the timeline stays truthful.
    """

    def __init__(self, source: VideoSource, analysis_fps: float) -> None:
        if analysis_fps <= 0:
            raise ValueError("analysis_fps must be positive")
        self.source = source
        self.fps = analysis_fps
        self._last_tick = -1

    def due_tick(self, loop_time: float) -> int | None:
        tick = math.floor(loop_time * self.fps + 1e-9)
        return tick if tick > self._last_tick else None

    def next_due_in(self, loop_time: float) -> float:
        """Seconds until the next grid point (0 if one is due now)."""
        if self.due_tick(loop_time) is not None:
            return 0.0
        return max(0.0, (self._last_tick + 1) / self.fps - loop_time)

    def sample(self, loop_time: float) -> Sample | None:
        tick = self.due_tick(loop_time)
        if tick is None:
            return None
        self._last_tick = tick
        t = tick / self.fps
        duration = self.source.duration
        video_time = t % duration
        frame = self.source.read_at(video_time)
        return Sample(tick, t, video_time, int(t // duration), self.source.frame_index_at(video_time), frame)
