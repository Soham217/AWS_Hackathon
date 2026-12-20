"""Entry points.

- ``python -m safehaven_worker``: the monolith worker (video analysis and matching in one process).
- ``python -m safehaven_worker edge``: the edge side (local person detection, only crops leave).
- ``python -m safehaven_worker cloud``: the cloud side (consumes the edge spool, scores open Cases).

Credentials come from the default boto3 chain (AWS_PROFILE=safehaven locally, the task role on Fargate).
The edge mode creates no AWS client at all.
"""

from __future__ import annotations

import signal
import threading
import time

import boto3
from botocore.config import Config

from . import logging_util as lg
from .cases import OpenCasePoller
from .cloud import CloudWorker
from .config import ConfigError, WorkerConfig, load_config
from .counting import CallCounter
from .detector import LocalJpegDetector, LocalPersonDetector, ModelError, PersonDetector
from .drone_track import DroneLocator, load_location_config
from .edge import EdgeAnalyzer, EdgeWorker
from .face import FaceSignal
from .label_scorer import AwsLabelScorer
from .llm import create_llm_provider
from .pipeline import CandidateScorer, FrameAnalyzer, Worker
from .resilience import CallLimiter
from .scorer import DescriptionScorer
from .spool import FileSpool
from .storage import FrameStore
from .store import Store
from .tracker import IouTracker
from .video import FrameSampler, VideoError, VideoSource


def _session_clients(cfg: WorkerConfig):
    session = boto3.Session(region_name=cfg.region)
    # One attempt at the botocore level: retries are ours, bounded, counted against the call cap.
    no_retry = Config(retries={"max_attempts": 1, "mode": "standard"}, region_name=cfg.region)
    return session, no_retry


def _candidates(cfg: WorkerConfig, rekognition, s3, dynamodb, sleep, counter: CallCounter | None = None
                ) -> tuple[FrameStore, CandidateScorer]:
    """Model provider, face signal and stores shared by the monolith and the cloud worker."""
    lim = cfg.limits
    # Model provider adapter (ADR 0004): config llm.provider. The per-minute cap and the call counter see
    # every attempt, retries included, whichever provider is selected.
    model_limiter = CallLimiter("model", lim.max_model_calls_per_minute)

    def before_model_attempt() -> None:
        model_limiter.acquire()
        if counter:
            counter.record("llm")

    llm = create_llm_provider(cfg.llm, before_attempt=before_model_attempt, sleep=sleep)
    frames = FrameStore(s3, cfg.bucket)
    candidates = CandidateScorer(
        cfg, DescriptionScorer(llm, model_limiter, fallback=AwsLabelScorer(rekognition)), frames,
        Store(dynamodb, cfg.sightings_table, cfg.match_alerts_table,
              DroneLocator(dynamodb, load_location_config())),
        faces=FaceSignal(cfg, rekognition, s3, dynamodb.Table(cfg.cases_table),
                         CallLimiter("rekognition-faces", lim.max_face_calls_per_minute), sleep),
    )
    return frames, candidates


def _local_detector(cfg: WorkerConfig) -> LocalPersonDetector:
    """The YOLO ONNX detector at edge.modelPath: used by the edge side and by the monolith with worker.detector=local."""
    return LocalPersonDetector(cfg.resolve_edge_model_path(), cfg.edge.input_size, cfg.edge.confidence,
                               cfg.edge.nms_iou, cfg.edge.model_format,
                               normalized_boxes=cfg.edge.normalized_boxes)


def build_worker(cfg: WorkerConfig, stop: threading.Event, counter: CallCounter | None = None,
                 video_path=None, clock=None) -> tuple[Worker, VideoSource]:
    """Wires the real boto3 clients to the monolith worker. ``clock`` defaults to a monotonic loop clock."""
    session, no_retry = _session_clients(cfg)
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
    if cfg.detector == "local":
        detector = LocalJpegDetector(_local_detector(cfg))
    else:
        detector = PersonDetector(rekognition, CallLimiter("rekognition", lim.max_rekognition_calls_per_minute),
                                  lim.person_min_confidence, lim.max_retries, sleep)
    frames, candidates = _candidates(cfg, rekognition, s3, dynamodb, sleep, counter)
    analyzer = FrameAnalyzer(cfg, detector, IouTracker(lim.track_iou_threshold, lim.track_max_gap_seconds),
                             frames, candidates)
    poller = OpenCasePoller(dynamodb, cfg.cases_table, lim.case_poll_seconds)
    worker = Worker(FrameSampler(source, cfg.analysis_fps), poller, analyzer, loop_clock, sleep, stop)
    return worker, source


def build_edge(cfg: WorkerConfig, stop: threading.Event, video_path=None, clock=None) -> tuple[EdgeWorker, VideoSource]:
    """Wires the local detector, tracker and spool for the edge side. Creates no AWS client."""
    source = VideoSource(video_path or cfg.resolve_video_path())
    t0 = time.monotonic()
    loop_clock = clock or (lambda: time.monotonic() - t0)
    sleep = lambda seconds: stop.wait(max(0.0, seconds))  # noqa: E731
    lim = cfg.limits
    detector = _local_detector(cfg)
    analyzer = EdgeAnalyzer(cfg, detector, IouTracker(lim.track_iou_threshold, lim.track_max_gap_seconds),
                            FileSpool(cfg.resolve_spool_dir(), cfg.edge.spool_max_messages))
    worker = EdgeWorker(FrameSampler(source, cfg.analysis_fps), analyzer, loop_clock, sleep, stop)
    return worker, source


def build_cloud(cfg: WorkerConfig, stop: threading.Event, clock=None) -> CloudWorker:
    """Wires the boto3 clients and the spool for the cloud side of the split pipeline."""
    session, no_retry = _session_clients(cfg)
    rekognition = session.client("rekognition", config=no_retry)
    s3 = session.client("s3", config=Config(region_name=cfg.region))
    dynamodb = session.resource("dynamodb", region_name=cfg.region)
    sleep = lambda seconds: stop.wait(max(0.0, seconds))  # noqa: E731
    lim = cfg.limits
    frames, candidates = _candidates(cfg, rekognition, s3, dynamodb, sleep)
    poller = OpenCasePoller(dynamodb, cfg.cases_table, lim.case_poll_seconds)
    spool = FileSpool(cfg.resolve_spool_dir(), cfg.edge.spool_max_messages)
    return CloudWorker(poller, spool, candidates, frames, clock or time.monotonic, sleep,
                       cfg.edge.batch_size, stop, idle_sleep_seconds=cfg.edge.poll_seconds)


def _install_signals(stop: threading.Event) -> None:
    def _shutdown(signum, _frame) -> None:
        lg.info("shutdown requested", signal=signum)
        stop.set()

    for name in ("SIGINT", "SIGTERM", "SIGBREAK"):
        if hasattr(signal, name):
            signal.signal(getattr(signal, name), _shutdown)


def _run_monolith() -> int:
    try:
        cfg = load_config()
        stop = threading.Event()
        counter = CallCounter()
        worker, source = build_worker(cfg, stop, counter)
    except (ConfigError, VideoError, ModelError) as err:
        lg.error("worker cannot start", error=str(err))
        return 2
    _install_signals(stop)
    lg.info("worker started", videoSeconds=round(source.duration, 2), videoFps=source.fps,
            analysisFps=cfg.analysis_fps, region=cfg.region, modelProvider=f"{cfg.llm.provider}/{cfg.llm.model_id}",
            detector=cfg.detector)
    try:
        worker.run()
    finally:
        source.close()
        lg.info("worker stopped", apiCalls=counter.snapshot())
    return 0


def _run_edge() -> int:
    try:
        cfg = load_config()
        stop = threading.Event()
        worker, source = build_edge(cfg, stop)
    except (ConfigError, VideoError, ModelError) as err:
        lg.error("edge worker cannot start", error=str(err))
        return 2
    _install_signals(stop)
    lg.info("edge worker started", videoSeconds=round(source.duration, 2), videoFps=source.fps,
            analysisFps=cfg.analysis_fps, spoolDir=str(cfg.resolve_spool_dir()))
    try:
        worker.run()
    finally:
        source.close()
        lg.info("edge worker stopped")
    return 0


def _run_cloud() -> int:
    try:
        cfg = load_config()
        stop = threading.Event()
        worker = build_cloud(cfg, stop)
    except ConfigError as err:
        lg.error("cloud worker cannot start", error=str(err))
        return 2
    _install_signals(stop)
    lg.info("cloud worker started", spoolDir=str(cfg.resolve_spool_dir()), region=cfg.region,
            modelProvider=f"{cfg.llm.provider}/{cfg.llm.model_id}")
    worker.run()
    lg.info("cloud worker stopped")
    return 0


def main(mode: str = "all") -> int:
    """``all`` (monolith), ``edge`` or ``cloud``."""
    lg.setup_logging()
    if mode == "edge":
        return _run_edge()
    if mode == "cloud":
        return _run_cloud()
    return _run_monolith()
