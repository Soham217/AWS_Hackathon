"""Amazon Bedrock Converse (the original provider). Credentials come from the default boto3 chain."""

from __future__ import annotations

import time
from collections.abc import Callable, Sequence
from typing import Any

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError, ConnectionError as BotoConnectionError, ReadTimeoutError

from .. import logging_util as lg
from .config import LlmSettings
from .normalise import clean_text, extract_json, structured_system_prompt
from .retry import with_retry
from .sanitise import sanitise
from .types import LlmImage, LlmOutputError, LlmProviderError

THROTTLE_CODES = frozenset({
    "ThrottlingException", "TooManyRequestsException", "ServiceUnavailableException", "ModelTimeoutException",
    "ModelNotReadyException", "InternalServerException", "RequestLimitExceeded", "ThrottledException",
    "LimitExceededException",
})
_FORMAT = {"image/jpeg": "jpeg", "image/png": "png", "image/webp": "webp"}


class BedrockProvider:
    provider = "bedrock"

    def __init__(self, settings: LlmSettings, client: Any | None = None,
                 before_attempt: Callable[[], None] | None = None,
                 sleep: Callable[[float], None] = time.sleep) -> None:
        self._s = settings
        self.model_id = settings.model_id
        # One attempt at the botocore level: retries are ours (same policy as the nvidia provider).
        self._client = client or boto3.Session(region_name=settings.region).client(
            "bedrock-runtime", config=Config(retries={"max_attempts": 1, "mode": "standard"},
                                             read_timeout=settings.timeout_seconds,
                                             connect_timeout=min(10.0, settings.timeout_seconds)))
        self._before = before_attempt
        self._sleep = sleep

    def generate_structured(self, *, task: str, system_prompt: str, user_text: str, json_schema: dict[str, Any],
                            max_tokens: int, images: Sequence[LlmImage] = (),
                            temperature: float | None = None) -> Any:
        text, finish = self._converse(task, structured_system_prompt(system_prompt, json_schema), user_text, images,
                                      temperature, max_tokens)
        return extract_json(text, finish)

    def generate_text(self, *, task: str, user_text: str, max_tokens: int, system_prompt: str | None = None,
                      temperature: float | None = None) -> str:
        text, finish = self._converse(task, system_prompt, user_text, (), temperature, max_tokens)
        out = clean_text(text)
        if not out:
            suffix = f" (finish reason: {finish})" if finish else ""
            raise LlmOutputError(f"model returned no text{suffix}", "empty")
        return out

    def _converse(self, task: str, system: str | None, user_text: str, images: Sequence[LlmImage],
                  temperature: float | None, max_tokens: int) -> tuple[str, str | None]:
        content: list[dict[str, Any]] = [
            {"image": {"format": _FORMAT[i.mime], "source": {"bytes": i.bytes}}} for i in images]
        content.append({"text": user_text})
        request: dict[str, Any] = {
            "modelId": self._s.model_id,
            "messages": [{"role": "user", "content": content}],
            "inferenceConfig": {"temperature": self._s.temperature if temperature is None else temperature,
                                "maxTokens": max_tokens},
        }
        if system:
            request["system"] = [{"text": system}]
        started = time.monotonic()
        value, attempts = with_retry(lambda _n: self._call(request), self._s.max_retries, self._sleep, self._before)
        lg.info("llm call", provider="bedrock", modelId=self._s.model_id, task=task, attempts=attempts,
                ms=round((time.monotonic() - started) * 1000))
        return value

    def _call(self, request: dict[str, Any]) -> tuple[str, str | None]:
        try:
            response = self._client.converse(**request)
        except ClientError as err:
            code = err.response.get("Error", {}).get("Code", "ClientError")
            status = err.response.get("ResponseMetadata", {}).get("HTTPStatusCode")
            retryable = code in THROTTLE_CODES or status == 429 or (isinstance(status, int) and status >= 500)
            msg = err.response.get("Error", {}).get("Message", "")
            raise LlmProviderError(f"bedrock {code}: {sanitise(msg)}", "bedrock", retryable, status) from None
        except ReadTimeoutError:
            raise LlmProviderError(f"bedrock request timed out after {self._s.timeout_seconds:g}s", "bedrock", True) from None
        except (BotoConnectionError, BotoCoreError) as err:
            raise LlmProviderError(f"bedrock {type(err).__name__}: {sanitise(str(err))}", "bedrock",
                                   isinstance(err, BotoConnectionError)) from None
        blocks = response.get("output", {}).get("message", {}).get("content", [])
        text = "".join(b["text"] for b in blocks if isinstance(b.get("text"), str))
        return text, response.get("stopReason")
