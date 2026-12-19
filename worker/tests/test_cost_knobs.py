"""Ticket 11: every cost setting is read from config/detection.json and reaches the object that enforces it.

Offline: boto3 clients are built but no AWS call is made.
"""

from __future__ import annotations

import copy
import json
import threading
from pathlib import Path

import pytest

from safehaven_worker.config import config_dir, load_config
from safehaven_worker.main import build_worker


def write_config(tmp_path: Path, drop: tuple[str, ...] = ("worker.maxBedrockCallsPerMinute",), **overrides) -> Path:
    det = json.loads((config_dir() / "detection.json").read_text(encoding="utf-8-sig"))
    det = copy.deepcopy(det)
    for dotted in drop:  # the deprecated alias is dropped so it cannot disagree with the override
        *head, last = dotted.split(".")
        cur = det
        for part in head:
            cur = cur[part]
        cur.pop(last, None)
    for dotted, value in overrides.items():
        cur = det
        *head, last = dotted.split(".")
        for part in head:
            cur = cur[part]
        cur[last] = value
    (tmp_path / "config").mkdir()
    (tmp_path / "config" / "aws.json").write_bytes((config_dir() / "aws.json").read_bytes())
    (tmp_path / "config" / "detection.json").write_text(json.dumps(det), encoding="utf-8")
    return tmp_path / "config"


def test_cost_knobs_are_read_from_detection_json(tmp_path):
    cfg = load_config(write_config(tmp_path, analysisFps=0.5, **{
        "worker.maxModelCallsPerMinute": 7, "worker.maxRekognitionCallsPerMinute": 11,
        "worker.maxFaceCallsPerMinute": 13, "worker.maxRetries": 1}))
    assert cfg.analysis_fps == 0.5
    assert cfg.limits.max_model_calls_per_minute == 7
    assert cfg.limits.max_rekognition_calls_per_minute == 11
    assert cfg.limits.max_face_calls_per_minute == 13
    assert cfg.limits.max_retries == 1


@pytest.mark.usefixtures("aws_ready")  # builds boto3 clients, which need a credential source (no call is made)
def test_the_configured_knobs_reach_the_limiters_and_the_sampler(tmp_path, video_path):
    cfg = load_config(write_config(tmp_path, analysisFps=0.5, **{
        "worker.maxModelCallsPerMinute": 7, "worker.maxRekognitionCallsPerMinute": 11,
        "worker.maxFaceCallsPerMinute": 13}))
    worker, source = build_worker(cfg, threading.Event(), video_path=video_path)
    try:
        analyzer = worker.analyzer
        assert worker.sampler.fps == 0.5
        assert analyzer.detector._limiter.max_per_minute == 11
        assert analyzer.candidates.scorer._limiter.max_per_minute == 7
        assert analyzer.candidates.faces._limiter.max_per_minute == 13
    finally:
        source.close()


@pytest.mark.parametrize("key,value", [("analysisFps", 0), ("worker.maxModelCallsPerMinute", 0), ("worker.maxFaceCallsPerMinute", 0)])
def test_a_zero_cost_knob_is_rejected_at_startup(tmp_path, key, value):
    from safehaven_worker.config import ConfigError
    with pytest.raises(ConfigError):
        load_config(write_config(tmp_path, **{key: value}))


def test_the_deprecated_bedrock_call_cap_key_still_works_alone(tmp_path):
    cfg = load_config(write_config(tmp_path, drop=("worker.maxModelCallsPerMinute", "worker.maxBedrockCallsPerMinute"),
                                   **{"worker.maxBedrockCallsPerMinute": 9}))
    assert cfg.limits.max_model_calls_per_minute == 9


def test_both_call_cap_keys_must_agree(tmp_path):
    from safehaven_worker.config import ConfigError
    with pytest.raises(ConfigError, match="differ"):
        load_config(write_config(tmp_path, drop=(), **{"worker.maxModelCallsPerMinute": 7, "worker.maxBedrockCallsPerMinute": 8}))
