"""Provider selection, config compatibility, key loading and the retry policy. No provider is mocked: the
selection tests build the real provider objects (no call is made) and the retry tests exercise the real loop."""

from __future__ import annotations

import copy
import json

import pytest

from safehaven_worker.config import ConfigError, config_dir, parse_config
from safehaven_worker.llm import LlmConfigError, create_llm_provider, load_nvidia_api_key, resolve_llm_settings
from safehaven_worker.llm.api_key import is_deployed
from safehaven_worker.llm.retry import with_retry
from safehaven_worker.llm.types import LlmProviderError

SHIPPED = json.loads((config_dir() / "detection.json").read_text(encoding="utf-8-sig"))
AWS = json.loads((config_dir() / "aws.json").read_text(encoding="utf-8-sig"))

NVIDIA = {
    "modelId": "nvidia/nemotron-3.5-super-vl-120b-a12b",
    "baseUrl": "https://integrate.api.nvidia.com/v1",
    "timeoutSeconds": 60,
    "maxRetries": 2,
    "jsonMode": True,
    "enableThinking": False,
}


def det(**edits):
    d = copy.deepcopy(SHIPPED)
    for dotted, value in edits.items():
        *head, last = dotted.split(".")
        cur = d
        for part in head:
            cur = cur[part]
        if value is ...:
            cur.pop(last, None)
        else:
            cur[last] = value
    return d


class TestSelection:
    def test_shipped_config_selects_bedrock(self):
        s = resolve_llm_settings(SHIPPED)
        assert s.provider == "bedrock" and s.model_id == "us.amazon.nova-2-lite-v1:0"
        p = create_llm_provider(s)
        assert (p.provider, p.model_id) == ("bedrock", s.model_id)

    def test_changing_only_the_provider_selects_nvidia(self):
        s = resolve_llm_settings(det(**{"llm.provider": "nvidia", "llm.nvidia": NVIDIA}))
        assert (s.provider, s.model_id, s.base_url) == ("nvidia", NVIDIA["modelId"], NVIDIA["baseUrl"])
        p = create_llm_provider(s)
        assert (p.provider, p.model_id) == ("nvidia", s.model_id)

    def test_changing_only_the_provider_selects_bedrock_with_nova_2_lite(self):
        s = resolve_llm_settings(det(**{"llm.provider": "bedrock"}))
        assert (s.provider, s.model_id, s.region) == ("bedrock", "us.amazon.nova-2-lite-v1:0", "us-east-1")
        p = create_llm_provider(s)  # builds the real boto3 client; no call is made
        assert (p.provider, p.model_id) == ("bedrock", "us.amazon.nova-2-lite-v1:0")

    def test_unknown_provider_fails_at_startup(self):
        with pytest.raises(ConfigError, match="llm.provider"):
            parse_config(AWS, det(**{"llm.provider": "openai"}), config_dir().parent)

    def test_selected_provider_without_its_block_fails_at_startup(self):
        with pytest.raises(ConfigError, match="llm.nvidia block is missing"):
            parse_config(AWS, det(**{"llm.provider": "nvidia", "llm.nvidia": ...}), config_dir().parent)

    def test_old_config_without_llm_means_bedrock(self):
        s = resolve_llm_settings(det(llm=...))
        assert (s.provider, s.model_id, s.temperature) == ("bedrock", SHIPPED["bedrock"]["modelId"], 0.0)

    def test_deprecated_model_id_fills_in_when_llm_bedrock_omits_it(self):
        d = det(**{"llm.provider": "bedrock", "llm.bedrock.modelId": ...})
        assert resolve_llm_settings(d).model_id == SHIPPED["bedrock"]["modelId"]

    def test_deprecated_keys_that_disagree_are_rejected(self):
        with pytest.raises(LlmConfigError, match="deprecated bedrock.modelId"):
            resolve_llm_settings(det(**{"llm.bedrock.modelId": "other.model"}))
        with pytest.raises(LlmConfigError, match="deprecated bedrock.temperature"):
            resolve_llm_settings(det(**{"llm.temperature": 0.5}))

    def test_neither_section_is_rejected(self):
        with pytest.raises(LlmConfigError):
            resolve_llm_settings(det(llm=..., bedrock=...))

    def test_unknown_keys_in_a_block_are_rejected(self):
        with pytest.raises(LlmConfigError, match="unknown key"):
            resolve_llm_settings(det(**{"llm.provider": "nvidia", "llm.nvidia": {**NVIDIA, "modelid": "x"}}))


class TestApiKey:
    @pytest.fixture
    def file(self, tmp_path):
        f = tmp_path / "nvidia.env"
        f.write_text("OTHER=1\nNVIDIA_API_KEY=file-key-value-123\n", encoding="utf-8")
        return f

    def test_environment_wins_over_the_file(self, file):
        assert load_nvidia_api_key({"NVIDIA_API_KEY": "env-key-value-123"}, file) == "env-key-value-123"

    def test_local_development_falls_back_to_the_file(self, file):
        assert load_nvidia_api_key({}, file) == "file-key-value-123"

    def test_deployed_container_never_reads_the_file(self, file):
        assert load_nvidia_api_key({"NODE_ENV": "production"}, file) is None
        assert load_nvidia_api_key({"SAFEHAVEN_ENV": "production"}, file) is None
        assert load_nvidia_api_key({"ECS_CONTAINER_METADATA_URI_V4": "http://169.254.170.2/v4/x"}, file) is None
        assert load_nvidia_api_key({"NODE_ENV": "production", "NVIDIA_API_KEY": "env-key-value-123"}, file) == "env-key-value-123"
        assert is_deployed({"NODE_ENV": "production"}) and not is_deployed({})

    def test_no_key_anywhere(self, tmp_path):
        assert load_nvidia_api_key({}, tmp_path / "missing.env") is None


class TestRetry:
    @staticmethod
    def err(status, retryable):
        return LlmProviderError(f"HTTP {status}", "nvidia", retryable, status)

    def test_retries_retryable_errors_up_to_the_bound(self):
        calls, sleeps, attempts = [], [], []

        def fn(n):
            calls.append(n)
            raise self.err(503, True)

        with pytest.raises(LlmProviderError, match="503"):
            with_retry(fn, 2, sleeps.append, lambda: attempts.append(1))
        assert len(calls) == 3 and len(sleeps) == 2 and len(attempts) == 3  # every attempt is counted

    def test_does_not_retry_client_errors(self):
        calls = []

        def fn(n):
            calls.append(n)
            raise self.err(401, False)

        with pytest.raises(LlmProviderError):
            with_retry(fn, 5, lambda s: None)
        assert len(calls) == 1

    def test_returns_value_and_attempts_after_a_transient_failure(self):
        def fn(n):
            if n < 2:
                raise self.err(429, True)
            return "ok"

        assert with_retry(fn, 4, lambda s: None) == ("ok", 3)

    def test_the_call_cap_stops_retrying(self):
        from safehaven_worker.resilience import CallBudgetExceeded, CallLimiter
        limiter = CallLimiter("model", 2)

        def fn(n):
            raise self.err(503, True)

        with pytest.raises(CallBudgetExceeded):
            with_retry(fn, 10, lambda s: None, limiter.acquire)
        assert limiter.used() == 2
