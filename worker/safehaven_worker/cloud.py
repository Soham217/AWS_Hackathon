"""Cloud side of the split pipeline: consumes the edge spool and scores against open Cases.

The edge sends only person crops (with box, capture time and frame size); this worker adds the Case
context: it uploads each crop under every open Case's S3 prefix, runs the description and face signals,
writes Sightings and raises Match Alerts. With no open Case the messages are dropped (nothing is scored),
mirroring the monolith, which analyses nothing while idle.

The full frame is never available here, so a Match Alert's annotated image is the crop with a label
(``imaging.annotate_label``) and the Sighting's ``frameKey`` points at the crop.
"""

from __future__ import annotations

import threading
import time
from collections.abc import Callable

import cv2
import numpy as np

from . import logging_util as lg
from .cases import OpenCase, OpenCasePoller
from .imaging import annotate_label
from .pipeline import CandidateScorer
from .spool import FileSpool, SpoolItem
from .storage import FrameStore, crop_key


class CloudWorker:
    """Takes CropMessages from the spool and scores them against every open Case."""

    def __init__(self, poller: OpenCasePoller, spool: FileSpool, candidates: CandidateScorer,
                 frames: FrameStore, clock: Callable[[], float], sleep: Callable[[float], None],
                 batch_size: int = 20, stop: threading.Event | None = None,
                 idle_sleep_seconds: float = 0.5) -> None:
        self.poller = poller
        self.spool = spool
        self.candidates = candidates
        self.frames = frames
        self.clock = clock
        self.sleep = sleep
        self.batch_size = batch_size
        self.stop = stop or threading.Event()
        self.idle_sleep_seconds = idle_sleep_seconds

    def _process(self, item: SpoolItem, cases: list[OpenCase]) -> int:
        """Scores one message for every open Case, then acknowledges it. Returns the alerts raised."""
        msg = item.message
        image = cv2.imdecode(np.frombuffer(item.crop_jpeg, np.uint8), cv2.IMREAD_COLOR)
        if image is None:
            lg.warn("edge message has an undecodable crop, dropped", stem=item.stem)
            self.spool.ack(item)
            return 0
        alerts = 0
        for case in cases:
            key = crop_key(case.case_id, msg.captured_ms, msg.sighting_id)
            self.frames.put_jpeg(key, item.crop_jpeg)
            outcome = self.candidates.score(
                case, msg.sighting_id, msg.box, msg.captured_ms, msg.video_time, item.crop_jpeg, key,
                lambda label: annotate_label(image, label), frame_size=msg.frame_size,
            )
            alerts += 1 if outcome.alerted else 0
        self.spool.ack(item)
        return alerts

    def step(self) -> str:
        """One step: 'idle' (spool empty), 'dropped' (no open Case) or 'scored'."""
        cases = self.poller.open_cases(self.clock())
        items = self.spool.take(self.batch_size)
        if not items:
            self.sleep(self.idle_sleep_seconds)
            return "idle"
        if not cases:
            for item in items:
                self.spool.ack(item)  # no open Case: nothing is scored, same as the monolith idle
            return "dropped"
        scored = alerts = 0
        for item in items:
            try:
                alerts += self._process(item, cases)
                scored += 1
            except Exception as err:  # a bad message must not stop the consumer
                lg.error("cloud message failed", stem=item.stem, error=lg.describe_error(err))
                self.spool.ack(item)
        lg.info("edge messages scored", messages=scored, alerts=alerts, openCases=len(cases))
        return "scored"

    def run(self) -> None:
        while not self.stop.is_set():
            try:
                self.step()
            except Exception as err:  # keep the worker alive; the next step retries
                lg.error("cloud step failed", error=lg.describe_error(err))
                self.sleep(1.0)
