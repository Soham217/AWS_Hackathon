"""The Rekognition-free path: worker.detector=local and the face signal through the recognition API only.

No AWS and no network: the S3 client, the Cases table and the recognition API are fakes. Rekognition is a
fake that fails the test if it is called at all.
"""

from __future__ import annotations

import copy
import io
import json
from pathlib import Path

import cv2
import numpy as np
import pytest

from safehaven_worker import recognition_client as rec
from safehaven_worker.cases import OpenCase
from safehaven_worker.config import ConfigError, load_config, parse_config
from safehaven_worker.detector import LocalJpegDetector, ModelError
from safehaven_worker.face import FaceSignal
from safehaven_worker.imaging import encode_jpeg
from safehaven_worker.resilience import CallLimiter

REPO_ROOT = Path(__file__).resolve().parents[2]


class NoRekognition:
    def __getattr__(self, name):
        raise AssertionError(f"Rekognition.{name} must not be called in recognition API mode")


class FakeS3:
    def __init__(self, objects: dict[str, bytes]):
        self.objects = objects

    def get_object(self, Bucket, Key):  # noqa: N803 - boto3 argument names
        return {"Body": io.BytesIO(self.objects[Key])}


class NoTable:
    def __getattr__(self, name):
        raise AssertionError(f"Cases table .{name} must not be written in recognition API mode")


def _jpeg() -> bytes:
    return encode_jpeg(np.full((64, 64, 3), 128, dtype=np.uint8))


def _case(photo_keys=("cases/c1/reference/1",)) -> OpenCase:
    return OpenCase(case_id="c1", portfolio={}, expires_at=None, photo_keys=tuple(photo_keys))


@pytest.fixture
def rec_api(monkeypatch):
    """Recognition API configured and answering; enroll and match are scripted per test."""
    monkeypatch.setenv("RECOGNITION_API_URL", "http://recognition.test")
    monkeypatch.setattr(rec, "is_available", lambda: True)
    calls = {"enroll": 0, "match": []}
    state = {"enroll": [0.1] * 512, "match": [91.5]}

    def enroll(_jpeg):
        calls["enroll"] += 1
        return state["enroll"]

    def match(emb, _jpeg):
        calls["match"].append(emb)
        return state["match"].pop(0) if state["match"] else None

    monkeypatch.setattr(rec, "enroll", enroll)
    monkeypatch.setattr(rec, "match", match)
    return calls, state


def _signal(cfg, s3) -> FaceSignal:
    return FaceSignal(cfg, NoRekognition(), s3, NoTable(), CallLimiter("faces", 100), lambda s: None, clock=lambda: 0.0)


class TestFaceSignalRecognitionApiOnly:
    def test_enrols_and_matches_without_rekognition(self, cfg, rec_api):
        calls, _ = rec_api
        signal = _signal(cfg, FakeS3({"cases/c1/reference/1": _jpeg()}))
        result = signal.face_signal(_case(), _jpeg())
        assert (result.similarity, result.usable, result.reason) == (91.5, True, "ok")
        assert calls["enroll"] == 1 and len(calls["match"]) == 1

    def test_reference_is_enrolled_once_per_case(self, cfg, rec_api):
        calls, state = rec_api
        state["match"] = [70.0, 75.0]
        signal = _signal(cfg, FakeS3({"cases/c1/reference/1": _jpeg()}))
        signal.face_signal(_case(), _jpeg())
        signal.face_signal(_case(), _jpeg())
        assert calls["enroll"] == 1

    def test_no_face_in_crop_is_not_usable(self, cfg, rec_api):
        _, state = rec_api
        state["match"] = []
        result = _signal(cfg, FakeS3({"cases/c1/reference/1": _jpeg()})).face_signal(_case(), _jpeg())
        assert (result.similarity, result.usable) == (None, False)

    def test_no_reference_face_retries_later(self, cfg, rec_api):
        calls, state = rec_api
        state["enroll"] = None
        signal = _signal(cfg, FakeS3({"cases/c1/reference/1": _jpeg()}))
        assert signal.face_signal(_case(), _jpeg()).usable is False
        assert signal.face_signal(_case(), _jpeg()).usable is False  # inside the retry delay: not asked again
        assert calls["enroll"] == 1

    def test_case_without_photo_has_no_face_signal(self, cfg, rec_api):
        calls, _ = rec_api
        result = _signal(cfg, FakeS3({})).face_signal(_case(photo_keys=()), _jpeg())
        assert result.usable is False and calls["enroll"] == 0


class TestDetectorSetting:
    def _raw(self):
        aws = json.loads((REPO_ROOT / "config" / "aws.json").read_text(encoding="utf-8"))
        det = json.loads((REPO_ROOT / "config" / "detection.json").read_text(encoding="utf-8"))
        return aws, det

    def test_shipped_config_uses_the_local_detector(self):
        assert load_config().detector == "local"

    def test_defaults_to_rekognition_when_absent(self):
        aws, det = self._raw()
        det = copy.deepcopy(det)
        det["worker"].pop("detector", None)
        assert parse_config(aws, det, REPO_ROOT).detector == "rekognition"

    def test_rejects_unknown_detector(self):
        aws, det = self._raw()
        det = copy.deepcopy(det)
        det["worker"]["detector"] = "magic"
        with pytest.raises(ConfigError):
            parse_config(aws, det, REPO_ROOT)


class TestLocalJpegDetector:
    def test_decodes_the_jpeg_and_delegates(self):
        seen = {}

        class Local:
            def detect(self, frame):
                seen["shape"] = frame.shape
                return [(0.1, 0.2, 0.3, 0.4)]

        img = np.zeros((48, 32, 3), dtype=np.uint8)
        ok, buf = cv2.imencode(".jpg", img)
        assert ok
        assert LocalJpegDetector(Local()).detect(buf.tobytes()) == [(0.1, 0.2, 0.3, 0.4)]
        assert seen["shape"] == (48, 32, 3)

    def test_undecodable_frame_raises_model_error(self):
        with pytest.raises(ModelError):
            LocalJpegDetector(object()).detect(b"not a jpeg")


class TestWorkerLlmOverride:
    def test_base_url_env_selects_the_openai_compatible_provider(self, cfg, monkeypatch):
        from safehaven_worker.llm import create_llm_provider
        monkeypatch.setenv("WORKER_LLM_BASE_URL", "http://localhost:11434/v1")
        monkeypatch.setenv("WORKER_LLM_MODEL_ID", "gemma4:e4b")
        monkeypatch.setenv("WORKER_LLM_REASONING_EFFORT", "none")
        p = create_llm_provider(cfg.llm)
        assert (p.provider, p.model_id) == ("custom", "gemma4:e4b")
        assert p.extra_body == {"reasoning_effort": "none"}

    def test_model_id_is_required(self, cfg, monkeypatch):
        from safehaven_worker.llm import LlmConfigError, create_llm_provider
        monkeypatch.setenv("WORKER_LLM_BASE_URL", "http://localhost:11434/v1")
        monkeypatch.delenv("WORKER_LLM_MODEL_ID", raising=False)
        with pytest.raises(LlmConfigError):
            create_llm_provider(cfg.llm)

    def test_unset_keeps_the_configured_provider(self, cfg, monkeypatch):
        from safehaven_worker.llm import create_llm_provider
        monkeypatch.delenv("WORKER_LLM_BASE_URL", raising=False)
        assert create_llm_provider(cfg.llm).provider == cfg.llm.provider
