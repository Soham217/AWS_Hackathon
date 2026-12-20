"""Reads config/detection.json ``llm`` (and the deprecated ``bedrock``) into one resolved settings object.
Same rules as backend/src/services/llm/config.ts:

- no ``llm`` section: the old config, so Bedrock with ``bedrock.modelId`` and ``bedrock.temperature``;
- the selected provider needs its block;
- a deprecated key and its replacement must not disagree.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from .types import LlmConfigError

PROVIDERS = ("nvidia", "bedrock", "openrouter", "local")
DEFAULT_NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1"
DEFAULT_OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1"
DEFAULT_BEDROCK_REGION = "us-east-1"


@dataclass(frozen=True)
class LlmSettings:
    provider: str  # "nvidia", "bedrock" or "openrouter"
    model_id: str
    temperature: float
    timeout_seconds: float
    max_retries: int
    region: str = DEFAULT_BEDROCK_REGION  # bedrock
    base_url: str = DEFAULT_NVIDIA_BASE_URL  # nvidia, openrouter
    json_mode: bool = True  # nvidia, openrouter: ask for response_format json_object on structured calls
    enable_thinking: bool | None = None  # nvidia: False sends chat_template_kwargs.enable_thinking=false
    min_output_tokens: int | None = None  # nvidia: floor for max_tokens
    reasoning_effort: str | None = None  # openrouter: off/low/medium/high -> reasoning body field


def _obj(parent: dict[str, Any], key: str, where: str) -> dict[str, Any] | None:
    v = parent.get(key)
    if v is None:
        return None
    if not isinstance(v, dict):
        raise LlmConfigError(f"{where}{key} must be an object")
    return v


def _check_keys(block: dict[str, Any], allowed: set[str], where: str) -> None:
    extra = sorted(set(block) - allowed)
    if extra:
        raise LlmConfigError(f"{where} has unknown key(s): {', '.join(extra)}")


def _num(block: dict[str, Any], key: str, where: str, default: float | None, lo: float | None = None,
         hi: float | None = None, integer: bool = False, positive: bool = False) -> float | None:
    if key not in block:
        return default
    v = block[key]
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        raise LlmConfigError(f"{where}.{key} must be a number")
    if integer and int(v) != v:
        raise LlmConfigError(f"{where}.{key} must be an integer")
    if positive and v <= 0:
        raise LlmConfigError(f"{where}.{key} must be greater than 0")
    if lo is not None and v < lo:
        raise LlmConfigError(f"{where}.{key} must be at least {lo}")
    if hi is not None and v > hi:
        raise LlmConfigError(f"{where}.{key} must be at most {hi}")
    return int(v) if integer else float(v)


def _text(block: dict[str, Any], key: str, where: str, default: str | None) -> str | None:
    if key not in block:
        return default
    v = block[key]
    if not isinstance(v, str) or not v.strip():
        raise LlmConfigError(f"{where}.{key} must be a non-empty string")
    return v


def _bool(block: dict[str, Any], key: str, where: str, default: bool | None) -> bool | None:
    if key not in block:
        return default
    if not isinstance(block[key], bool):
        raise LlmConfigError(f"{where}.{key} must be true or false")
    return block[key]


def resolve_llm_settings(det: dict[str, Any]) -> LlmSettings:
    llm = _obj(det, "llm", "")
    legacy = _obj(det, "bedrock", "")
    legacy_model = legacy_temp = None
    if legacy is not None:
        legacy_model = _text(legacy, "modelId", "bedrock", None)
        legacy_temp = _num(legacy, "temperature", "bedrock", None, 0, 1)
        if legacy_model is None or legacy_temp is None:
            raise LlmConfigError("bedrock.modelId and bedrock.temperature are both required when bedrock is present")

    if llm is None:
        if legacy is None:
            raise LlmConfigError('config needs an "llm" section (or the deprecated "bedrock" section)')
        return LlmSettings("bedrock", str(legacy_model), float(legacy_temp or 0), 60.0, 2)

    _check_keys(llm, {"provider", "temperature", "nvidia", "bedrock", "openrouter", "local"}, "llm")
    provider = llm.get("provider")
    if provider not in PROVIDERS:
        raise LlmConfigError(f"llm.provider must be one of {', '.join(PROVIDERS)}; got {provider!r}")
    temperature = _num(llm, "temperature", "llm", None, 0, 1)
    if legacy is not None and temperature is not None and temperature != legacy_temp:
        raise LlmConfigError("llm.temperature and the deprecated bedrock.temperature differ: remove bedrock.temperature")
    temp = temperature if temperature is not None else (legacy_temp if legacy_temp is not None else 0.0)

    nv = _obj(llm, "nvidia", "llm.")
    br = _obj(llm, "bedrock", "llm.")
    orouter = _obj(llm, "openrouter", "llm.")
    local = _obj(llm, "local", "llm.")
    bedrock_model = legacy_model
    if br is not None:
        _check_keys(br, {"modelId", "region", "timeoutSeconds", "maxRetries"}, "llm.bedrock")
        own = _text(br, "modelId", "llm.bedrock", None)
        if own is not None and legacy_model is not None and own != legacy_model:
            raise LlmConfigError("llm.bedrock.modelId and the deprecated bedrock.modelId differ: remove bedrock.modelId")
        bedrock_model = own or legacy_model

    if provider == "nvidia":
        if nv is None:
            raise LlmConfigError('llm.provider is "nvidia" but the llm.nvidia block is missing')
        _check_keys(nv, {"modelId", "baseUrl", "timeoutSeconds", "maxRetries", "jsonMode", "enableThinking",
                         "minOutputTokens"}, "llm.nvidia")
        model = _text(nv, "modelId", "llm.nvidia", None)
        if model is None:
            raise LlmConfigError("llm.nvidia.modelId is required")
        min_out = _num(nv, "minOutputTokens", "llm.nvidia", None, 1, integer=True)
        return LlmSettings(
            provider="nvidia", model_id=model, temperature=float(temp),
            timeout_seconds=float(_num(nv, "timeoutSeconds", "llm.nvidia", 60.0, positive=True) or 60.0),
            max_retries=int(_num(nv, "maxRetries", "llm.nvidia", 2, 0, 10, integer=True) or 0),
            base_url=str(_text(nv, "baseUrl", "llm.nvidia", DEFAULT_NVIDIA_BASE_URL)),
            json_mode=bool(_bool(nv, "jsonMode", "llm.nvidia", True)),
            enable_thinking=_bool(nv, "enableThinking", "llm.nvidia", None),
            min_output_tokens=int(min_out) if min_out is not None else None,
        )

    if provider == "openrouter":
        if orouter is None:
            raise LlmConfigError('llm.provider is "openrouter" but the llm.openrouter block is missing')
        _check_keys(orouter, {"modelId", "baseUrl", "timeoutSeconds", "maxRetries", "jsonMode", "reasoningEffort"}, "llm.openrouter")
        model = _text(orouter, "modelId", "llm.openrouter", None)
        if model is None:
            raise LlmConfigError("llm.openrouter.modelId is required")
        effort = _text(orouter, "reasoningEffort", "llm.openrouter", None)
        if effort is not None and effort not in ("off", "low", "medium", "high"):
            raise LlmConfigError("llm.openrouter.reasoningEffort must be off, low, medium or high")
        return LlmSettings(
            provider="openrouter", model_id=model, temperature=float(temp),
            timeout_seconds=float(_num(orouter, "timeoutSeconds", "llm.openrouter", 60.0, positive=True) or 60.0),
            max_retries=int(_num(orouter, "maxRetries", "llm.openrouter", 2, 0, 10, integer=True) or 0),
            base_url=str(_text(orouter, "baseUrl", "llm.openrouter", DEFAULT_OPENROUTER_BASE_URL)),
            json_mode=bool(_bool(orouter, "jsonMode", "llm.openrouter", False)),
            reasoning_effort=effort,
        )

    if provider == "local":
        if local is None:
            raise LlmConfigError('llm.provider is "local" but the llm.local block is missing')
        _check_keys(local, {"modelId"}, "llm.local")
        model = _text(local, "modelId", "llm.local", None)
        if model is None:
            raise LlmConfigError("llm.local.modelId is required")
        return LlmSettings(provider="local", model_id=model, temperature=float(temp),
                           timeout_seconds=0.0, max_retries=0)

    if bedrock_model is None:
        raise LlmConfigError('llm.provider is "bedrock" but there is no llm.bedrock.modelId (or deprecated bedrock.modelId)')
    b = br or {}
    return LlmSettings(
        provider="bedrock", model_id=bedrock_model, temperature=float(temp),
        timeout_seconds=float(_num(b, "timeoutSeconds", "llm.bedrock", 60.0, positive=True) or 60.0),
        max_retries=int(_num(b, "maxRetries", "llm.bedrock", 2, 0, 10, integer=True) or 0),
        region=str(_text(b, "region", "llm.bedrock", DEFAULT_BEDROCK_REGION)),
    )
