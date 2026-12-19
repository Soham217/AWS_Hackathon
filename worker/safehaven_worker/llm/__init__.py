"""Model provider adapter (ADR 0004). ``create_llm_provider`` picks the provider from config/detection.json
``llm.provider``; the rest of the worker only sees the narrow ``LlmProvider`` interface."""

from __future__ import annotations

import time
from collections.abc import Callable
from typing import Any

from .. import logging_util as lg
from .api_key import load_nvidia_api_key, load_openrouter_api_key
from .bedrock import BedrockProvider
from .config import LlmSettings, resolve_llm_settings
from .normalise import chat_messages, extract_json, structured_system_prompt
from .nvidia import NvidiaProvider
from .openrouter import OpenRouterProvider
from .local_vlm import LocalVlmProvider
from .sanitise import sanitise
from .types import LlmConfigError, LlmImage, LlmOutputError, LlmProvider, LlmProviderError

__all__ = [
    "LlmConfigError", "LlmImage", "LlmOutputError", "LlmProvider", "LlmProviderError", "LlmSettings",
    "chat_messages", "create_llm_provider", "extract_json", "load_nvidia_api_key", "load_openrouter_api_key",
    "resolve_llm_settings", "sanitise", "structured_system_prompt",
]


def create_llm_provider(settings: LlmSettings, before_attempt: Callable[[], None] | None = None,
                        sleep: Callable[[float], None] = time.sleep, bedrock_client: Any | None = None) -> LlmProvider:
    """``before_attempt`` runs before every provider attempt, retries included: the worker passes its
    per-minute call cap and call counter through it."""
    if settings.provider == "nvidia":
        if not load_nvidia_api_key():
            lg.warn("NVIDIA_API_KEY is not available: model calls will fail until it is set", provider="nvidia")
        return NvidiaProvider(settings, load_nvidia_api_key, before_attempt, sleep)
    if settings.provider == "openrouter":
        if not load_openrouter_api_key():
            lg.warn("OPENROUTER_API_KEY is not available: model calls will fail until it is set", provider="openrouter")
        return OpenRouterProvider(settings, load_openrouter_api_key, before_attempt, sleep)
    if settings.provider == "local":
        return LocalVlmProvider(settings, before_attempt, sleep)
    if settings.provider == "bedrock":
        return BedrockProvider(settings, bedrock_client, before_attempt, sleep)
    raise LlmConfigError(f"unknown llm.provider {settings.provider!r}")
