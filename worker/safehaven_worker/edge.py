"""Edge side (runs on the drone): local person detection, only human crops leave the device.

No AWS call and no Case data: the edge does not know which child is missing. It samples the video
source, detects people with a local model, tracks them across frames and puts one padded crop per
person into the spool (see ``spool.py``). The cloud worker consumes the spool.

Tracking ids are the Sighting ids used by the cloud side, so a person keeps one id across frames.
"""

from __future__ import annotations

import threading
import time
from collections.abc import Callable
from dataclasses import dataclass

from . import logging_util as lg
from .config import WorkerConfig
from .detector import LocalPersonDetector
from .imaging import crop_long_enough, crop_person, encode_jpeg
from .spool import CropMessage, FileSpool
from .tracker import IouTracker
from .video import FrameSampler, Sample, VideoError


@dataclass
class EdgeStats:
    persons: int = 0
    sent: int = 0
    skipped: int = 0  # crop too small or empty


class EdgeAnalyzer:
    """Turns one sampled frame into zero or more ``CropMessage``s. Never sends the full frame."""

    def __init__(self, cfg: WorkerConfig, detector: LocalPersonDetector, tracker: IouTracker,
                 spool: FileSpool, wall_ms: Callable[[], int] | None = None) -> None:
        self.cfg = cfg
        self.detector = detector
        self.tracker = tracker
        self.spool = spool
        self._wall_ms = wall_ms or (lambda: int(time.time() * 1000))
        self._loop_index: int | None = None

    def analyze(self, sample: Sample) -> EdgeStats:
        stats = EdgeStats()
        if self._loop_index is not None and sample.loop_index != self._loop_index:
            self.tracker.reset()  # the scene jumps when the footage wraps
        self._loop_index = sample.loop_index
        boxes = self.detector.detect(sample.frame)
        matched, _expired = self.tracker.update(boxes, sample.loop_time)
        stats.persons = len(boxes)
        captured_ms = self._wall_ms()
        height, width = sample.frame.shape[:2]
        for track, box_index in matched:
            box = boxes[box_index]
            if not crop_long_enough(sample.frame, box, self.cfg.limits.min_crop_pixels):
                stats.skipped += 1
                continue
            crop = crop_person(sample.frame, box, self.cfg.limits.crop_padding_fraction)
            if crop is None:
                stats.skipped += 1
                continue
            message = CropMessage(
                sighting_id=track.sighting_id,
                captured_ms=captured_ms,
                video_time=round(sample.video_time, 3),
                loop_index=sample.loop_index,
                box=box,
                frame_size=(width, height),
            )
            self.spool.put(message, encode_jpeg(crop))
            stats.sent += 1
        return stats


class EdgeWorker:
    """Samples the looping video and sends detected people to the spool. No cloud dependency."""

    def __init__(self, sampler: FrameSampler, analyzer: EdgeAnalyzer, clock: Callable[[], float],
                 sleep: Callable[[float], None], stop: threading.Event | None = None,
                 idle_sleep_seconds: float = 0.5) -> None:
        self.sampler = sampler
        self.analyzer = analyzer
        self.clock = clock
        self.sleep = sleep
        self.stop = stop or threading.Event()
        self.idle_sleep_seconds = idle_sleep_seconds

    def step(self) -> str:
        """One scheduling step: 'waiting' (next grid point not due) or 'analyzed'."""
        now = self.clock()
        wait = self.sampler.next_due_in(now)
        if wait > 0:
            self.sleep(min(wait, self.idle_sleep_seconds))
            return "waiting"
        sample = self.sampler.sample(now)
        if sample is None:
            return "waiting"
        stats = self.analyzer.analyze(sample)
        lg.info("edge frame analyzed", tick=sample.tick, videoTime=round(sample.video_time, 2),
                loop=sample.loop_index, persons=stats.persons, sent=stats.sent, skipped=stats.skipped)
        return "analyzed"

    def run(self) -> None:
        while not self.stop.is_set():
            try:
                self.step()
            except VideoError as err:
                lg.error("video read failed", error=lg.describe_error(err))
                self.sleep(1.0)
            except Exception as err:  # keep the worker alive; the next step retries
                lg.error("edge step failed", error=lg.describe_error(err))
                self.sleep(1.0)
