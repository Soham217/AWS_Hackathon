"""Real calls to the NVIDIA-hosted API through the Python adapter. They run when NVIDIA_API_KEY (or, for local
development, .secrets/nvidia.env) is available and skip with a clear message otherwise. Nothing is mocked."""

from __future__ import annotations

import dataclasses
import json
import re
import urllib.request

import pytest

from safehaven_worker.config import config_dir
from safehaven_worker.llm import LlmImage, LlmProviderError, load_nvidia_api_key, resolve_llm_settings
from safehaven_worker.llm.nvidia import NvidiaProvider
from safehaven_worker.scorer import SCORE_JSON_SCHEMA, SYSTEM_PROMPT, DescriptionScorer, ScoreFormatError
from tests.conftest import TMP_DIR

KEY = load_nvidia_api_key()
needs_key = pytest.mark.skipif(KEY is None, reason="NVIDIA_API_KEY is not set and .secrets/nvidia.env is missing: real NVIDIA calls skipped")

DET = json.loads((config_dir() / "detection.json").read_text(encoding="utf-8-sig"))
if "nvidia" not in DET.get("llm", {}):
    pytest.skip("the shipped config has no llm.nvidia block: NVIDIA integration tests skipped", allow_module_level=True)
# These tests exercise the NVIDIA-hosted API directly, whatever the shipped llm.provider is.
SETTINGS = resolve_llm_settings({**DET, "llm": {**DET["llm"], "provider": "nvidia"}})
HINDI = "\u0932\u093e\u0932 \u091c\u0948\u0915\u0947\u091f \u0914\u0930 \u0928\u0940\u0932\u093e \u092c\u0948\u0917 \u0935\u093e\u0932\u093e \u091b\u0939 \u0938\u093e\u0932 \u0915\u093e \u0932\u0921\u093c\u0915\u093e"
PHOTO_URL = "https://commons.wikimedia.org/wiki/Special:FilePath/Boy-in-brown-hoodie-carrying-red-backpack-while-walking-on-207697.jpg?width=640"
PHOTO_PATH = TMP_DIR / "boy-cc0.jpg"  # gitignored; CC0 photo, not committed
NO_WAIT = lambda s: None  # noqa: E731


def provider(**changes):
    s = dataclasses.replace(SETTINGS, **changes)
    return NvidiaProvider(s, lambda: KEY, sleep=NO_WAIT)


@pytest.fixture(scope="module")
def photo() -> bytes:
    if not PHOTO_PATH.exists():
        PHOTO_PATH.parent.mkdir(parents=True, exist_ok=True)
        req = urllib.request.Request(PHOTO_URL, headers={"User-Agent": "SafeHavenAerialHackathon/1.0 (test fixture download)"})
        try:
            PHOTO_PATH.write_bytes(urllib.request.urlopen(req, timeout=30).read())
        except OSError as err:
            pytest.skip(f"cannot download the CC0 test photo (offline or rate limited): {err}")
    return PHOTO_PATH.read_bytes()


def skip_on_image_outage(err: LlmProviderError):
    # The provider's image safety screening has been down for hours at a time: report it, never fake a pass.
    if err.status == 503 and re.search(r"content safety screening", str(err), re.I):
        pytest.skip(f"provider image screening unavailable: {err}")
    raise err


@needs_key
def test_text_json_task_hindi_description():
    data = provider().generate_structured(
        task="it-portfolio-hi",
        system_prompt=("You extract a structured description of a missing child. Output ONLY one JSON object with keys "
                       "language, clothing [{item, colour}], jacketColour, backpack {present, colour}, approximateAge. "
                       "Write values in English. Use null for anything not stated."),
        user_text=HINDI, json_schema={"type": "object"}, max_tokens=1000)
    assert isinstance(data, dict)
    assert "red" in str(data.get("jacketColour")).lower()
    assert "blue" in str((data.get("backpack") or {}).get("colour")).lower()


@needs_key
def test_plain_text_task():
    text = provider().generate_text(task="it-text", user_text="Reply with the single word: ready", max_tokens=50)
    assert "ready" in text.lower()


@needs_key
def test_image_json_task_through_the_description_scorer(photo):
    scorer = DescriptionScorer(provider())
    portfolio = {"originalText": "x", "language": "en", "clothing": [{"item": "hoodie", "colour": "brown"}],
                 "jacketColour": "brown", "backpack": {"present": True, "colour": "red"}, "heightCue": None,
                 "approximateAge": "6 years", "hair": None, "otherDetails": []}
    try:
        result = scorer.score(photo, portfolio)
    except LlmProviderError as err:
        skip_on_image_outage(err)
    except ScoreFormatError:
        raise
    assert result.attributes and result.reasoning
    assert result.score >= 60  # the brown hoodie and red backpack are in the photo


@needs_key
class TestErrorsNeverContainTheKey:
    @staticmethod
    def clean(err: Exception):
        text = f"{type(err).__name__}: {err}"
        assert KEY not in text
        assert not re.search(r"nvapi-[A-Za-z0-9_-]{10,}", text)
        assert not re.search(r"Bearer\s+[A-Za-z0-9]", text)
        assert "data:image" not in text

    def test_unknown_model(self):
        with pytest.raises(LlmProviderError) as caught:
            provider(model_id="nvidia/does-not-exist-model", max_retries=0).generate_text(task="it-bad-model", user_text="hi", max_tokens=5)
        assert caught.value.status and caught.value.status >= 400
        self.clean(caught.value)

    def test_rejected_key_does_not_echo_the_key_it_was_given(self):
        wrong = "nvapi-THIS-IS-NOT-A-REAL-KEY-0123456789"
        p = NvidiaProvider(dataclasses.replace(SETTINGS, max_retries=0), lambda: wrong, sleep=NO_WAIT)
        with pytest.raises(LlmProviderError) as caught:
            p.generate_text(task="it-bad-key", user_text="hi", max_tokens=5)
        assert wrong not in str(caught.value) and "nvapi-" not in str(caught.value)
        self.clean(caught.value)

    def test_unreachable_endpoint(self):
        with pytest.raises(LlmProviderError) as caught:
            provider(base_url="http://127.0.0.1:9/v1", max_retries=0).generate_text(task="it-down", user_text="hi", max_tokens=5)
        assert caught.value.retryable
        self.clean(caught.value)

    def test_timeout(self):
        with pytest.raises(LlmProviderError) as caught:
            provider(timeout_seconds=0.001, max_retries=0).generate_text(task="it-timeout", user_text="hi", max_tokens=5)
        assert re.search(r"timed out|network", str(caught.value))
        self.clean(caught.value)


def test_without_a_key_the_call_fails_with_a_clear_error_that_names_the_variable():
    from safehaven_worker.llm import LlmConfigError
    p = NvidiaProvider(SETTINGS, lambda: None, sleep=NO_WAIT)
    with pytest.raises(LlmConfigError, match="NVIDIA_API_KEY is not set"):
        p.generate_text(task="no-key", user_text="hi", max_tokens=5)
