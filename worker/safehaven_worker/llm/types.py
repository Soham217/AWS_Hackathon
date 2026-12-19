"""Model provider adapter (ADR 0004), Python side. Same semantics as backend/src/services/llm/.

The adapter only transports: it never validates the content of the JSON and never invents or repairs values.
Contract: backend/README.md, section "Model provider adapter".
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any, Protocol

IMAGE_MIMES = ("image/jpeg", "image/png", "image/webp")


@dataclass(frozen=True)
class LlmImage:
    bytes: bytes
    mime: str  # one of IMAGE_MIMES


class LlmConfigError(Exception):
    """Wrong or missing configuration (unknown provider, missing API key). Never retried."""


class LlmProviderError(Exception):
    """The provider call failed (HTTP error, throttling, timeout, network). The message is sanitised."""

    def __init__(self, message: str, provider: str, retryable: bool, status: int | None = None) -> None:
        super().__init__(message)
        self.provider = provider
        self.retryable = retryable
        self.status = status


class LlmOutputError(Exception):
    """The provider answered but returned no usable text or text that is not JSON. ``kind`` is
    ``empty`` or ``invalid_json``. The message is sanitised."""

    def __init__(self, message: str, kind: str) -> None:
        super().__init__(message)
        self.kind = kind


class LlmProvider(Protocol):
    provider: str
    model_id: str

    def generate_structured(self, *, task: str, system_prompt: str, user_text: str, json_schema: dict[str, Any],
                            max_tokens: int, images: Sequence[LlmImage] = (),
                            temperature: float | None = None) -> Any:
        """Returns the parsed JSON value the model produced. The caller validates it strictly."""

    def generate_text(self, *, task: str, user_text: str, max_tokens: int, system_prompt: str | None = None,
                      temperature: float | None = None) -> str:
        """Returns the plain text the model produced (trimmed). The caller validates it."""
