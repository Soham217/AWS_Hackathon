"""Loads and strictly validates config/aws.json and config/detection.json.

Invalid or missing keys stop the process with a clear message (same rule as the backend).
"""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .decision import MatchConfig
from .llm.config import LlmSettings, resolve_llm_settings
from .llm.types import LlmConfigError


class ConfigError(Exception):
    pass


def config_dir() -> Path:
    env = os.environ.get("SAFEHAVEN_CONFIG_DIR")
    if env:
        return Path(env).resolve()
    return Path(__file__).resolve().parents[2] / "config"


def _read(path: Path) -> dict[str, Any]:
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
    except OSError as err:
        raise ConfigError(f"Cannot read {path}: {err}") from err
    except json.JSONDecodeError as err:
        raise ConfigError(f"Cannot parse {path}: {err}") from err
    if not isinstance(data, dict):
        raise ConfigError(f"{path} must contain a JSON object")
    return data


def _get(obj: dict[str, Any], dotted: str, file: str) -> Any:
    cur: Any = obj
    for part in dotted.split("."):
        if not isinstance(cur, dict) or part not in cur:
            raise ConfigError(f"Invalid {file}: missing key '{dotted}'")
        cur = cur[part]
    return cur


def _num(obj: dict[str, Any], dotted: str, file: str, lo: float | None = None, hi: float | None = None,
         integer: bool = False, positive: bool = False) -> float:
    v = _get(obj, dotted, file)
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        raise ConfigError(f"Invalid {file}: '{dotted}' must be a number")
    if integer and int(v) != v:
        raise ConfigError(f"Invalid {file}: '{dotted}' must be an integer")
    if positive and v <= 0:
        raise ConfigError(f"Invalid {file}: '{dotted}' must be greater than 0")
    if lo is not None and v < lo:
        raise ConfigError(f"Invalid {file}: '{dotted}' must be at least {lo}")
    if hi is not None and v > hi:
        raise ConfigError(f"Invalid {file}: '{dotted}' must be at most {hi}")
    return int(v) if integer else float(v)


def _str(obj: dict[str, Any], dotted: str, file: str, allow_empty: bool = False) -> str:
    v = _get(obj, dotted, file)
    if not isinstance(v, str) or (not allow_empty and not v.strip()):
        raise ConfigError(f"Invalid {file}: '{dotted}' must be a non-empty string")
    return v


def _bool(obj: dict[str, Any], dotted: str, file: str) -> bool:
    v = _get(obj, dotted, file)
    if not isinstance(v, bool):
        raise ConfigError(f"Invalid {file}: '{dotted}' must be true or false")
    return v



def _model_calls_cap(det: dict[str, Any], file: str) -> int:
    """``worker.maxModelCallsPerMinute`` (preferred) or the deprecated ``worker.maxBedrockCallsPerMinute``."""
    worker = det.get("worker") if isinstance(det.get("worker"), dict) else {}
    new, old = "maxModelCallsPerMinute" in worker, "maxBedrockCallsPerMinute" in worker
    if not new and not old:
        raise ConfigError(f"Invalid {file}: missing key 'worker.maxModelCallsPerMinute'")
    new_v = int(_num(det, "worker.maxModelCallsPerMinute", file, 1, integer=True)) if new else None
    old_v = int(_num(det, "worker.maxBedrockCallsPerMinute", file, 1, integer=True)) if old else None
    if new_v is not None and old_v is not None and new_v != old_v:
        raise ConfigError(f"Invalid {file}: worker.maxModelCallsPerMinute and the deprecated "
                          "worker.maxBedrockCallsPerMinute differ: remove the deprecated key")
    return new_v if new_v is not None else int(old_v)  # type: ignore[arg-type]


def _llm(det: dict[str, Any], file: str) -> LlmSettings:
    try:
        return resolve_llm_settings(det)
    except LlmConfigError as err:
        raise ConfigError(f"Invalid {file}: {err}") from err

@dataclass(frozen=True)
class WorkerLimits:
    person_min_confidence: float
    crop_padding_fraction: float
    min_crop_pixels: int
    track_iou_threshold: float
    track_max_gap_seconds: float
    case_poll_seconds: float
    max_rekognition_calls_per_minute: int
    max_model_calls_per_minute: int
    max_face_calls_per_minute: int
    max_retries: int
    sighting_history_frames: int


@dataclass(frozen=True)
class FaceQualityConfig:
    min_face_pixels: float
    min_sharpness: float
    min_brightness: float
    max_pose_yaw: float
    min_confidence: float
    crop_padding_fraction: float  # padding around the face box for the SearchFacesByImage crop


@dataclass(frozen=True)
class EdgeConfig:
    """Edge-side settings (local detection and the spool shared with the cloud worker)."""
    model_path: str  # YOLO ONNX file; may be empty until the team supplies it, edge mode refuses to start then
    model_format: str  # "yolov8" or "yolov5" (output layout)
    input_size: int  # square model input, pixels
    confidence: float  # minimum person score (0 to 1)
    nms_iou: float  # NMS overlap threshold (0 to 1)
    normalized_boxes: bool  # the ONNX output is 0..1 instead of input pixels
    spool_dir: str  # where the edge writes crops; relative paths resolve from the repository root
    spool_max_messages: int  # the spool drops the oldest message beyond this
    poll_seconds: float  # cloud side: how often to look for messages / open Cases
    batch_size: int  # cloud side: messages taken per step


@dataclass(frozen=True)
class WorkerConfig:
    region: str
    bucket: str
    cases_table: str
    sightings_table: str
    match_alerts_table: str
    llm: LlmSettings
    match: MatchConfig
    analysis_fps: float
    video_path: str  # may be empty until the footage is supplied; the worker refuses to start then
    limits: WorkerLimits
    repo_root: Path
    face_quality: FaceQualityConfig
    edge: EdgeConfig
    collection_prefix: str = "safehaven-"  # per-Case Rekognition collection: <prefix><caseId>
    # Person detector of the monolith worker: "rekognition" (DetectLabels) or "local" (the YOLO ONNX model
    # at edge.modelPath, no AWS call). Optional in config, defaults to "rekognition".
    detector: str = "rekognition"

    def resolve_video_path(self) -> Path:
        if not self.video_path.strip():
            raise ConfigError(
                "config/detection.json 'video.path' is empty. Set it to the pre-recorded footage "
                "(relative paths are resolved from the repository root)."
            )
        p = Path(self.video_path)
        if not p.is_absolute():
            p = self.repo_root / p
        if not p.is_file():
            raise ConfigError(f"Video file not found: {p}")
        return p

    def resolve_edge_model_path(self) -> Path:
        if not self.edge.model_path.strip():
            raise ConfigError(
                "config/detection.json 'edge.modelPath' is empty. Set it to the YOLO ONNX model "
                "(relative paths are resolved from the repository root)."
            )
        p = Path(self.edge.model_path)
        if not p.is_absolute():
            p = self.repo_root / p
        if not p.is_file():
            raise ConfigError(f"YOLO model file not found: {p}")
        return p

    def resolve_spool_dir(self) -> Path:
        p = Path(self.edge.spool_dir)
        return p if p.is_absolute() else self.repo_root / p


def parse_config(aws: dict[str, Any], det: dict[str, Any], repo_root: Path) -> WorkerConfig:
    a, d = "config/aws.json", "config/detection.json"
    weights_face = _num(det, "weights.face", d, 0, 1)
    weights_desc = _num(det, "weights.description", d, 0, 1)
    if abs(weights_face + weights_desc - 1) > 1e-9:
        raise ConfigError(f"Invalid {d}: weights.face + weights.description must equal 1")
    size = _num(det, "window.size", d, 1, integer=True)
    passes = _num(det, "window.requiredPasses", d, 1, integer=True)
    if passes > size:
        raise ConfigError(f"Invalid {d}: window.requiredPasses must not exceed window.size")
    match = MatchConfig(
        weight_face=weights_face,
        weight_description=weights_desc,
        match_threshold=_num(det, "matchThreshold", d, 0, 100),
        min_face_similarity=_num(det, "minFaceSimilarity", d, 0, 100),
        window_size=int(size),
        required_passes=int(passes),
    )
    limits = WorkerLimits(
        person_min_confidence=_num(det, "worker.personMinConfidence", d, 0, 100),
        crop_padding_fraction=_num(det, "worker.cropPaddingFraction", d, 0, 1),
        min_crop_pixels=int(_num(det, "worker.minCropPixels", d, 1, integer=True)),
        track_iou_threshold=_num(det, "worker.trackIouThreshold", d, 0, 1),
        track_max_gap_seconds=_num(det, "worker.trackMaxGapSeconds", d, positive=True),
        case_poll_seconds=_num(det, "worker.casePollSeconds", d, positive=True),
        max_rekognition_calls_per_minute=int(_num(det, "worker.maxRekognitionCallsPerMinute", d, 1, integer=True)),
        max_model_calls_per_minute=_model_calls_cap(det, d),
        max_face_calls_per_minute=int(_num(det, "worker.maxFaceCallsPerMinute", d, 1, integer=True)),
        max_retries=int(_num(det, "worker.maxRetries", d, 0, 10, integer=True)),
        sighting_history_frames=int(_num(det, "worker.sightingHistoryFrames", d, 1, integer=True)),
    )
    if limits.sighting_history_frames < match.window_size:
        raise ConfigError(f"Invalid {d}: worker.sightingHistoryFrames must be at least window.size")
    video = _get(det, "video", d)
    if not isinstance(video, dict):
        raise ConfigError(f"Invalid {d}: 'video' must be an object")
    face_quality = FaceQualityConfig(
        min_face_pixels=_num(det, "faceQuality.minFacePixels", d, 1),
        min_sharpness=_num(det, "faceQuality.minSharpness", d, 0, 100),
        min_brightness=_num(det, "faceQuality.minBrightness", d, 0, 100),
        max_pose_yaw=_num(det, "faceQuality.maxPoseYaw", d, 0, 180),
        min_confidence=_num(det, "faceQuality.minConfidence", d, 0, 100),
        crop_padding_fraction=_num(det, "faceQuality.cropPaddingFraction", d, 0, 1),
    )
    edge = EdgeConfig(
        model_path=_str(det, "edge.modelPath", d, allow_empty=True),
        model_format=_str(det, "edge.modelFormat", d),
        input_size=int(_num(det, "edge.inputSize", d, 32, integer=True)),
        confidence=_num(det, "edge.confidence", d, 0, 1),
        nms_iou=_num(det, "edge.nmsIou", d, 0, 1),
        normalized_boxes=_bool(det, "edge.normalizedBoxes", d),
        spool_dir=_str(det, "edge.spoolDir", d),
        spool_max_messages=int(_num(det, "edge.spoolMaxMessages", d, 1, integer=True)),
        poll_seconds=_num(det, "edge.pollSeconds", d, positive=True),
        batch_size=int(_num(det, "edge.batchSize", d, 1, integer=True)),
    )
    if edge.model_format not in ("yolov8", "yolov5"):
        raise ConfigError(f"Invalid {d}: 'edge.modelFormat' must be yolov8 or yolov5")
    return WorkerConfig(
        region=_str(aws, "region", a),
        bucket=_str(aws, "bucket", a),
        cases_table=_str(aws, "tables.cases", a),
        sightings_table=_str(aws, "tables.sightings", a),
        match_alerts_table=_str(aws, "tables.matchAlerts", a),
        llm=_llm(det, d),
        match=match,
        analysis_fps=_num(det, "analysisFps", d, positive=True),
        video_path=_str(det, "video.path", d, allow_empty=True),
        limits=limits,
        repo_root=repo_root,
        face_quality=face_quality,
        edge=edge,
        collection_prefix=_str(aws, "rekognitionCollectionPrefix", a),
        detector=_detector(det, d),
    )


def _detector(det: dict[str, Any], file: str) -> str:
    """``worker.detector``: optional, "rekognition" (default) or "local"."""
    worker = det.get("worker") if isinstance(det.get("worker"), dict) else {}
    value = worker.get("detector", "rekognition")
    if value not in ("rekognition", "local"):
        raise ConfigError(f"Invalid {file}: 'worker.detector' must be rekognition or local")
    return value


def load_config(directory: Path | None = None) -> WorkerConfig:
    directory = directory or config_dir()
    return parse_config(_read(directory / "aws.json"), _read(directory / "detection.json"), directory.parent)
