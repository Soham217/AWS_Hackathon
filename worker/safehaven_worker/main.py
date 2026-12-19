"""Entry point: ``python -m safehaven_worker``.

Credentials come from the default boto3 chain (AWS_PROFILE=safehaven locally, the task role on Fargate).
"""

from __future__ import annotations

import signal
import sys
import threading
import time

import boto3
from botocore.config import Config

from . import logging_util as lg
from .cases import OpenCasePoller
from .config import ConfigError, WorkerConfig, load_config
from .counting import CallCounter
from .detector import PersonDetector
from .face import FaceSignal
from .llm import create_llm_provider
from .drone_track import DroneLocator, load_location_config
from .pipeline import FrameAnalyzer, Worker
from .resilience import CallLimiter
from .scorer import DescriptionScorer
from .storage import FrameStore
from .store import Store
from .tracker import IouTracker
from .video import FrameSampler, VideoError, VideoSource


def build_worker(cfg: WorkerConfig, stop: threading.Event, counter: CallCounter | None = None,
                 video_path=None, clock=None) -> tuple[Worker, VideoSource]:
    """Wires the real boto3 clients to the worker. ``clock`` defaults to a monotonic loop clock."""
    session = boto3.Session(region_name=cfg.region)
    # One attempt at the botocore level: retries are ours, bounded, counted against the call cap.
    no_retry = Config(retries={"max_attempts": 1, "mode": "standard"}, region_name=cfg.region)
    rekognition = session.client("rekognition", config=no_retry)
    s3 = session.client("s3", config=Config(region_name=cfg.region))
    dynamodb = session.resource("dynamodb", region_name=cfg.region)
    if counter:
        for c in (rekognition, s3):
            counter.attach(c)

    source = VideoSource(video_path or cfg.resolve_video_path())
    t0 = time.monotonic()
    loop_clock = clock or (lambda: time.monotonic() - t0)
    sleep = lambda seconds: stop.wait(max(0.0, seconds))  # noqa: E731 - wakes immediately on shutdown
    lim = cfg.limits
    detector = PersonDetector(rekognition, CallLimiter("rekognition", lim.max_rekognition_calls_per_minute),
                              lim.person_min_confidence, lim.max_retries, sleep)
    # Model provider adapter (ADR 0004): config llm.provider. The per-minute cap and the call counter see
    # every attempt, retries included, whichever provider is selected.
    model_limiter = CallLimiter("model", lim.max_model_calls_per_minute)

    def before_model_attempt() -> None:
        model_limiter.acquire()
        if counter:
            counter.record("llm")

    llm = create_llm_provider(cfg.llm, before_attempt=before_model_attempt, sleep=sleep)
    scorer = DescriptionScorer(llm, model_limiter)
    tracker = IouTracker(lim.track_iou_threshold, lim.track_max_gap_seconds)
    faces = FaceSignal(cfg, rekognition, s3, dynamodb.Table(cfg.cases_table),
                       CallLimiter("rekognition-faces", lim.max_face_calls_per_minute), sleep)
    analyzer = FrameAnalyzer(cfg, detector, scorer, tracker, FrameStore(s3, cfg.bucket),
                             Store(dynamodb, cfg.sightings_table, cfg.match_alerts_table,
                                   DroneLocator(dynamodb, load_location_config())),
                             faces=faces)
    poller = OpenCasePoller(dynamodb, cfg.cases_table, lim.case_poll_seconds)
    worker = Worker(FrameSampler(source, cfg.analysis_fps), poller, analyzer, loop_clock, sleep, stop)
    return worker, source


def main() -> int:
    lg.setup_logging()
    try:
        cfg = load_config()
        stop = threading.Event()
        counter = CallCounter()
        worker, source = build_worker(cfg, stop, counter)
    except (ConfigError, VideoError) as err:
        lg.error("worker cannot start", error=str(err))
        return 2

    def _shutdown(signum, _frame) -> None:
        lg.info("shutdown requested", signal=signum)
        stop.set()

    for name in ("SIGINT", "SIGTERM", "SIGBREAK"):
        if hasattr(signal, name):
            signal.signal(getattr(signal, name), _shutdown)

    lg.info("worker started", videoSeconds=round(source.duration, 2), videoFps=source.fps,
            analysisFps=cfg.analysis_fps, region=cfg.region, modelProvider=f"{cfg.llm.provider}/{cfg.llm.model_id}")
    try:
        worker.run()
    finally:
        source.close()
        lg.info("worker stopped", apiCalls=counter.snapshot())
    return 0


if __name__ == "__main__":
    sys.exit(main())
