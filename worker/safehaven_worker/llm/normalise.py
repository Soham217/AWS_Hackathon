"""Pure functions that fix the request and response shapes. The TypeScript adapter implements the same
functions; backend/test/fixtures/llm-contract.json is the shared test vector for both."""

from __future__ import annotations

import base64
import json
import re
from collections.abc import Sequence
from typing import Any

from .types import LlmImage, LlmOutputError

_THINK_BLOCK = re.compile(r"^<think>[\s\S]*?</think>", re.IGNORECASE)
_FENCE = re.compile(r"^```(?:json)?\s*([\s\S]*?)\s*```$", re.IGNORECASE)


def structured_system_prompt(system_prompt: str, json_schema: dict[str, Any]) -> str:
    """The system prompt plus the JSON Schema, the same text on every provider."""
    schema = json.dumps(json_schema, separators=(",", ":"), ensure_ascii=False)
    return f"{system_prompt}\n\nThe JSON object must conform to this JSON Schema:\n{schema}"


def data_url(image: LlmImage) -> str:
    return f"data:{image.mime};base64,{base64.b64encode(image.bytes).decode('ascii')}"


def chat_messages(system_prompt: str | None, user_text: str, images: Sequence[LlmImage] = ()) -> list[dict[str, Any]]:
    """OpenAI-compatible messages: images first (as data URLs), then the user text."""
    messages: list[dict[str, Any]] = []
    if system_prompt:
        messages.append({"role": "system", "content": system_prompt})
    if not images:
        messages.append({"role": "user", "content": user_text})
    else:
        content: list[dict[str, Any]] = [{"type": "image_url", "image_url": {"url": data_url(i)}} for i in images]
        content.append({"type": "text", "text": user_text})
        messages.append({"role": "user", "content": content})
    return messages


def clean_text(raw: str) -> str:
    """Drops a leading reasoning block and trims."""
    return _THINK_BLOCK.sub("", raw, count=1).strip()


def _reject_constant(name: str) -> Any:
    raise ValueError(f"{name} is not valid JSON")


def extract_json(raw: str, finish_reason: str | None = None) -> Any:
    """Parses the model text as JSON. The only tolerated wrapper is one markdown code fence (and a leading
    reasoning block). Anything else that is not JSON is an LlmOutputError: nothing is repaired or guessed."""
    body = clean_text(raw)
    if not body:
        suffix = f" (finish reason: {finish_reason})" if finish_reason else ""
        raise LlmOutputError(f"model returned no text{suffix}", "empty")
    fence = _FENCE.match(body)
    if fence:
        body = fence.group(1)
    try:
        return json.loads(body, parse_constant=_reject_constant)
    except ValueError as err:
        raise LlmOutputError("model output is not valid JSON", "invalid_json") from err
