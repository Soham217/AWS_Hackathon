"""Edge/cloud split: local detector helpers, spool, edge filtering and cloud consumption.

Offline: no AWS call is made and no YOLO model file is needed (the ONNX path is only checked for a
clear error when the file is missing; decode/NMS are tested on synthetic output arrays).
"""

from __future__ import annotations

import json

import cv2
import numpy as np
import pytest

from safehaven_worker.cases import OpenCase
from safehaven_worker.cloud import CloudWorker
from safehaven_worker.config import ConfigError, load_config
from safehaven_worker.detector import (
    LocalPersonDetector, ModelError, decode_yolo_output, letterbox, nms, to_frame_box,
)
from safehaven_worker.edge import EdgeAnalyzer
from safehaven_worker.imaging import encode_jpeg
from safehaven_worker.pipeline import CandidateScorer
from safehaven_worker.scorer import Attribute, DescriptionScore
from safehaven_worker.spool import CropMessage, FileSpool
from safehaven_worker.store import Store
from safehaven_worker.tracker import IouTracker
from safehaven_worker.video import FrameSampler, VideoSource


# -- local detector (pure helpers) ---------------------------------------------------------------------

def test_letterbox_pads_and_maps_back_to_the_full_frame():
    frame = np.zeros((480, 640, 3), dtype=np.uint8)
    square, scale, pad_x, pad_y = letterbox(frame, 640)
    assert square.shape == (640, 640, 3) and scale == 1.0 and (pad_x, pad_y) == (0, 80)
    box = to_frame_box((0, 80, 640, 560), scale, pad_x, pad_y, 640, 480)
    assert box == pytest.approx((0.0, 0.0, 1.0, 1.0))


def test_to_frame_box_clamps_and_drops_empty_boxes():
    assert to_frame_box((-50, -50, 500, 500), 0.5, 10, 10, 1000, 800) == pytest.approx((0.0, 0.0, 0.98, 1.0))
    assert to_frame_box((10, 10, 10, 50), 1.0, 0, 0, 100, 100) is None  # zero width


def _yolov8_output(anchors: list[tuple[float, float, float, float, float]]) -> np.ndarray:
    """(1, 4 + 80, N) with the given (cx, cy, w, h, person score) anchors."""
    rows = np.zeros((84, len(anchors)), dtype=np.float32)
    for i, (cx, cy, w, h, score) in enumerate(anchors):
        rows[:4, i] = (cx, cy, w, h)
        rows[4, i] = score
    return rows[None, ...]


def test_decode_yolov8_output_keeps_person_boxes_above_confidence():
    out = _yolov8_output([(320, 320, 100, 200, 0.9), (100, 100, 50, 50, 0.1)])
    boxes = decode_yolo_output(out, "yolov8", confidence=0.4)
    assert len(boxes) == 1
    assert boxes[0] == pytest.approx((270, 220, 370, 420, 0.9))


def test_decode_yolov5_output_multiplies_objectness_with_the_class_score():
    row = np.zeros((1, 2, 85), dtype=np.float32)
    row[0, 0, :4] = (100, 100, 40, 60)
    row[0, 0, 4] = 0.8  # objectness
    row[0, 0, 5] = 0.5  # person
    row[0, 1, :4] = (300, 300, 40, 60)
    row[0, 1, 4] = 0.9
    row[0, 1, 5] = 0.1  # person, product below the threshold
    boxes = decode_yolo_output(row, "yolov5", confidence=0.3)
    assert len(boxes) == 1
    assert boxes[0] == pytest.approx((80, 70, 120, 130, 0.4))


def test_decode_rejects_an_output_with_too_few_columns():
    with pytest.raises(ValueError, match="columns"):
        decode_yolo_output(np.zeros((1, 3, 10), dtype=np.float32), "yolov8", 0.4)


def test_decode_scales_normalized_exports_to_input_pixels():
    out = _yolov8_output([(0.5, 0.5, 0.25, 0.5, 0.9)])  # cx, cy, w, h in 0..1
    pixels = decode_yolo_output(out, "yolov8", confidence=0.4, input_size=640)
    normalized = decode_yolo_output(out, "yolov8", confidence=0.4, input_size=640, normalized=True)
    assert pixels[0][:4] == pytest.approx((0.375, 0.25, 0.625, 0.75))
    assert normalized[0][:4] == pytest.approx((240, 160, 400, 480))
    with pytest.raises(ValueError, match="input_size"):
        decode_yolo_output(out, "yolov8", confidence=0.4, normalized=True)


def test_nms_keeps_the_best_of_overlapping_boxes():
    boxes = [(0, 0, 10, 10, 0.9), (1, 1, 11, 11, 0.8), (100, 100, 110, 110, 0.7)]
    assert nms(boxes, iou_threshold=0.3) == [0, 2]


def test_local_detector_reports_a_missing_model_file(tmp_path):
    with pytest.raises(ModelError, match="not found"):
        LocalPersonDetector(tmp_path / "missing.onnx")


# -- spool ----------------------------------------------------------------------------------------------

def _message(captured_ms: int, sighting_id: str = "sight0000001") -> CropMessage:
    return CropMessage(sighting_id, captured_ms, 1.5, 0, (0.1, 0.2, 0.3, 0.4), (1280, 720))


def test_spool_roundtrip_is_capture_ordered_and_acked(tmp_path):
    spool = FileSpool(tmp_path / "spool", max_messages=10)
    spool.put(_message(2_000), b"newer")
    spool.put(_message(1_000), b"older")  # written later but captured earlier
    items = spool.take(10)
    assert [i.message.captured_ms for i in items] == [1_000, 2_000]
    assert [i.crop_jpeg for i in items] == [b"older", b"newer"]
    assert spool.count() == 2
    for item in items:
        spool.ack(item)
    assert spool.take(10) == [] and spool.count() == 0


def test_spool_drops_the_oldest_message_when_full(tmp_path):
    spool = FileSpool(tmp_path / "spool", max_messages=2)
    for ts in (1_000, 2_000, 3_000):
        spool.put(_message(ts), b"x")
    assert spool.count() == 2
    assert [i.message.captured_ms for i in spool.take(10)] == [2_000, 3_000]


def test_spool_discards_unreadable_messages(tmp_path):
    spool = FileSpool(tmp_path / "spool", max_messages=10)
    (tmp_path / "spool").mkdir()
    (tmp_path / "spool" / "0000000001000-s1-aaaaaaaa.json").write_text("{not json", encoding="utf-8")
    (tmp_path / "spool" / "0000000001000-s1-aaaaaaaa.jpg").write_bytes(b"x")
    assert spool.take(10) == []
    assert spool.count() == 0


def test_spool_message_json_is_strict():
    with pytest.raises(ValueError):
        CropMessage.from_json(json.dumps({"version": 1, "sightingId": "s1"}))
    with pytest.raises(ValueError, match="version"):
        CropMessage.from_json(_message(1_000).to_json().replace('"version": 1', '"version": 99'))
    assert CropMessage.from_json(_message(1_000).to_json()) == _message(1_000)


# -- edge analyzer: only human crops leave ---------------------------------------------------------------

class FixedDetector:
    """Returns the same boxes for every frame (stand-in for the YOLO model, which needs a model file)."""

    def __init__(self, boxes):
        self.boxes = boxes
        self.calls = 0

    def detect(self, frame):
        self.calls += 1
        return list(self.boxes)


def test_edge_analyzer_sends_only_person_crops(video_path, tmp_path, cfg):
    spool = FileSpool(tmp_path / "spool", max_messages=100)
    box = (0.25, 0.25, 0.25, 0.25)
    analyzer = EdgeAnalyzer(cfg, FixedDetector([box]), IouTracker(0.3, 3.0), spool, wall_ms=lambda: 1_700_000_000_000)
    src = VideoSource(video_path)
    try:
        sampler = FrameSampler(src, analysis_fps=1.0)
        ticks = [sampler.sample(t) for t in (0.0, 1.0, 2.0)]
        stats = [analyzer.analyze(s) for s in ticks]
    finally:
        src.close()
    assert [s.persons for s in stats] == [1, 1, 1]
    assert [s.sent for s in stats] == [1, 1, 1]
    items = spool.take(10)
    assert len(items) == 3
    assert len({i.message.sighting_id for i in items}) == 1  # same person, same Sighting id across frames
    assert all(i.message.frame_size == (320, 240) for i in items)
    assert all(i.message.box == box for i in items)
    for item in items:
        crop = cv2.imdecode(np.frombuffer(item.crop_jpeg, np.uint8), cv2.IMREAD_COLOR)
        assert crop is not None and crop.shape[0] < 240 and crop.shape[1] < 320  # a crop, not the frame
        spool.ack(item)


def test_edge_analyzer_starts_new_sightings_after_the_video_wraps(video_path, tmp_path, cfg):
    spool = FileSpool(tmp_path / "spool", max_messages=100)
    ticks = iter((1_700_000_000_000, 1_700_000_001_000))
    analyzer = EdgeAnalyzer(cfg, FixedDetector([(0.25, 0.25, 0.25, 0.25)]), IouTracker(0.3, 3.0), spool,
                            wall_ms=lambda: next(ticks))
    src = VideoSource(video_path)
    try:
        sampler = FrameSampler(src, analysis_fps=1.0)
        before = analyzer.analyze(sampler.sample(0.0))
        after = analyzer.analyze(sampler.sample(3.0))  # 3 s clip: the loop wrapped
    finally:
        src.close()
    items = spool.take(10)
    assert before.sent == after.sent == 1
    assert items[0].message.sighting_id != items[1].message.sighting_id
    assert items[1].message.loop_index == 1


# -- cloud side: scoring the crops against an open Case --------------------------------------------------

class FakeScorer:
    def __init__(self, score: float) -> None:
        self.value = score

    def score(self, crop_jpeg, portfolio):
        return DescriptionScore(self.value, (Attribute("jacket", "red", "red", True),), "red jacket visible")


class FakeFrames:
    def __init__(self) -> None:
        self.puts: dict[str, bytes] = {}

    def put_jpeg(self, key: str, data: bytes) -> None:
        self.puts[key] = data


class FakeStore:
    def __init__(self) -> None:
        self.alerts = []
        self.sightings = []

    def expiry_for(self, case_expires_at, now_s):
        return Store.expiry_for(case_expires_at, now_s)

    def put_alert(self, draft):
        self.alerts.append(draft)
        return f"alert{len(self.alerts)}"

    def put_sighting(self, state):
        self.sightings.append(state)


class FixedPoller:
    def __init__(self, cases):
        self.cases = cases

    def open_cases(self, loop_time):
        return self.cases


CASE = OpenCase("case1", {"clothing": "red jacket"}, None)
CROP = encode_jpeg(np.full((40, 20, 3), 128, dtype=np.uint8))


def _candidate_scorer(cfg):
    frames, store = FakeFrames(), FakeStore()
    scorer = CandidateScorer(cfg, FakeScorer(90.0), frames, store)
    return scorer, frames, store


def test_candidate_window_rule_raises_one_alert_then_stops_scoring(cfg):
    scorer, frames, store = _candidate_scorer(cfg)
    annotate = lambda label: np.full((40, 20, 3), 128, dtype=np.uint8)
    outcomes = [scorer.score(CASE, "s1", (0.1, 0.1, 0.2, 0.2), 1_700_000_000_000 + i * 1000, float(i), CROP,
                             "cases/case1/crops/x.jpg", annotate, frame_size=(320, 240)) for i in range(4)]
    assert [o.alerted for o in outcomes] == [False, False, True, False]
    assert outcomes[3].ignored
    assert len(store.alerts) == 1
    assert store.alerts[0].frame_size == (320, 240)
    assert len([k for k in frames.puts if "/crops/" in k]) == 3  # a crop per scored frame, not after the alert
    assert len([k for k in frames.puts if "/annotated/" in k]) == 1


def test_cloud_worker_drops_messages_without_an_open_case(tmp_path, cfg):
    spool = FileSpool(tmp_path / "spool", 10)
    spool.put(_message(1_000), CROP)
    scorer, frames, store = _candidate_scorer(cfg)
    worker = CloudWorker(FixedPoller([]), spool, scorer, frames, clock=lambda: 0.0, sleep=lambda s: None)
    assert worker.step() == "dropped"
    assert spool.count() == 0 and store.sightings == []


def test_cloud_worker_scores_messages_for_an_open_case(tmp_path, cfg):
    spool = FileSpool(tmp_path / "spool", 10)
    spool.put(_message(1_000), CROP)
    scorer, frames, store = _candidate_scorer(cfg)
    worker = CloudWorker(FixedPoller([CASE]), spool, scorer, frames, clock=lambda: 0.0, sleep=lambda s: None)
    assert worker.step() == "scored"
    assert spool.count() == 0
    assert len(store.sightings) == 1 and store.sightings[0].sighting_id == "sight0000001"
    assert list(frames.puts) == ["cases/case1/crops/0000000001000-sight0000001.jpg"]


# -- config ----------------------------------------------------------------------------------------------

def test_edge_config_defaults_and_unset_model_path():
    cfg = load_config()
    assert cfg.edge.model_format in ("yolov8", "yolov5")
    assert cfg.edge.spool_max_messages >= 1
    assert cfg.resolve_spool_dir().is_absolute()
    if not cfg.edge.model_path.strip():
        with pytest.raises(ConfigError, match="edge.modelPath"):
            cfg.resolve_edge_model_path()


def test_invalid_edge_values_are_rejected(tmp_path):
    import copy

    from safehaven_worker.config import config_dir
    det = copy.deepcopy(json.loads((config_dir() / "detection.json").read_text(encoding="utf-8-sig")))
    det["edge"]["modelFormat"] = "ssd"
    (tmp_path / "config").mkdir()
    (tmp_path / "config" / "aws.json").write_bytes((config_dir() / "aws.json").read_bytes())
    (tmp_path / "config" / "detection.json").write_text(json.dumps(det), encoding="utf-8")
    with pytest.raises(ConfigError, match="edge.modelFormat"):
        load_config(tmp_path / "config")
