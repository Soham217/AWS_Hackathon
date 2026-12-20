"""NVIDIA-hosted API: OpenAI-compatible chat/completions. Images travel as data URLs."""

from __future__ import annotations

import json
import socket
import time
import urllib.error
import urllib.request
from collections.abc import Callable, Sequence
from typing import Any

from .. import logging_util as lg
from .config import LlmSettings
from .normalise import chat_messages, clean_text, extract_json, structured_system_prompt
from .retry import with_retry
from .sanitise import sanitise
from .types import LlmConfigError, LlmImage, LlmOutputError, LlmProviderError


class NvidiaProvider:
    provider = "nvidia"
    key_name = "NVIDIA_API_KEY"
    key_hint = ".secrets/nvidia.env"
    extra_body: dict[str, Any] = {}  # merged into every request body (subclasses)

    def __init__(self, settings: LlmSettings, api_key: Callable[[], str | None],
                 before_attempt: Callable[[], None] | None = None,
                 sleep: Callable[[float], None] = time.sleep) -> None:
        self._s = settings
        self.model_id = settings.model_id
        self._api_key = api_key  # called on every request, so a key set later is found
        self._before = before_attempt
        self._sleep = sleep
        self._url = settings.base_url.rstrip("/") + "/chat/completions"

    def generate_structured(self, *, task: str, system_prompt: str, user_text: str, json_schema: dict[str, Any],
                            max_tokens: int, images: Sequence[LlmImage] = (),
                            temperature: float | None = None) -> Any:
        messages = chat_messages(structured_system_prompt(system_prompt, json_schema), user_text, images)
        text, finish = self._chat(task, messages, temperature, max_tokens, json_mode=True)
        return extract_json(text, finish)

    def generate_text(self, *, task: str, user_text: str, max_tokens: int, system_prompt: str | None = None,
                      temperature: float | None = None) -> str:
        text, finish = self._chat(task, chat_messages(system_prompt, user_text), temperature, max_tokens, json_mode=False)
        out = clean_text(text)
        if not out:
            suffix = f" (finish reason: {finish})" if finish else ""
            raise LlmOutputError(f"model returned no text{suffix}", "empty")
        return out

    def _chat(self, task: str, messages: list[dict[str, Any]], temperature: float | None, max_tokens: int,
              json_mode: bool) -> tuple[str, str | None]:
        key = self._api_key()
        if not key:
            raise LlmConfigError(f"{self.key_name} is not set. Set the environment variable "
                                 f"(local development may use {self.key_hint}).")
        s = self._s
        body: dict[str, Any] = {
            "model": s.model_id, "messages": messages,
            "temperature": s.temperature if temperature is None else temperature,
            "max_tokens": max(max_tokens, s.min_output_tokens or 0),
        }
        if json_mode and s.json_mode:
            body["response_format"] = {"type": "json_object"}
        if s.enable_thinking is False:
            body["chat_template_kwargs"] = {"enable_thinking": False}
        body.update(self.extra_body)
        payload = json.dumps(body, ensure_ascii=False).encode("utf-8")
        headers = {"Authorization": f"Bearer {key}", "Content-Type": "application/json", "Accept": "application/json"}
        started = time.monotonic()
        value, attempts = with_retry(lambda _n: self._post(payload, headers, key), s.max_retries, self._sleep,
                                     self._before)
        lg.info("llm call", provider=self.provider, modelId=s.model_id, task=task, attempts=attempts,
                ms=round((time.monotonic() - started) * 1000))
        return value

    def _post(self, payload: bytes, headers: dict[str, str], key: str) -> tuple[str, str | None]:
        timeout = self._s.timeout_seconds
        req = urllib.request.Request(self._url, data=payload, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=timeout) as res:
                raw = res.read().decode("utf-8", errors="replace")
        except urllib.error.HTTPError as err:
            try:
                body = err.read().decode("utf-8", errors="replace")
            except OSError:
                body = ""
            status = err.code
            raise LlmProviderError(f"{self.provider} HTTP {status}: {sanitise(_error_message(body), [key])}",
                                   self.provider, status in (408, 429) or status >= 500, status) from None
        except (socket.timeout, TimeoutError):
            raise LlmProviderError(f"{self.provider} request timed out after {self._s.timeout_seconds:g}s",
                                   self.provider, True) from None
        except urllib.error.URLError as err:
            if isinstance(err.reason, (socket.timeout, TimeoutError)):
                raise LlmProviderError(f"{self.provider} request timed out after {self._s.timeout_seconds:g}s",
                                       self.provider, True) from None
            reason = getattr(err.reason, "strerror", None) or type(err.reason).__name__
            raise LlmProviderError(f"{self.provider} network error: {sanitise(str(reason), [key])}",
                                   self.provider, True) from None
        except OSError as err:
            raise LlmProviderError(f"{self.provider} network error: {sanitise(str(err), [key])}",
                                   self.provider, True) from None
        return _parse_chat(raw, key, self.provider)


def _error_message(raw: str) -> str:
    try:
        j = json.loads(raw)
    except ValueError:
        return raw
    if isinstance(j, dict):
        err = j.get("error")
        if isinstance(err, str):
            return err
        if isinstance(err, dict) and isinstance(err.get("message"), str):
            return err["message"]
        for k in ("detail", "message", "title"):
            if isinstance(j.get(k), str):
                return j[k]
    return raw


def _parse_chat(raw: str, key: str, provider: str = "nvidia") -> tuple[str, str | None]:
    try:
        j = json.loads(raw)
    except ValueError:
        raise LlmProviderError(f"{provider} returned a non-JSON response: {sanitise(raw, [key])}", provider, False) from None
    choice = (j.get("choices") or [{}])[0] if isinstance(j, dict) else {}
    content = (choice.get("message") or {}).get("content")
    if isinstance(content, str):
        text = content
    elif isinstance(content, list):
        text = "".join(p.get("text", "") for p in content if isinstance(p, dict) and isinstance(p.get("text"), str))
    else:
        text = ""
    return text, choice.get("finish_reason")


class OpenAICompatibleProvider(NvidiaProvider):
    """Any OpenAI-compatible chat/completions server (Ollama, llama.cpp, vLLM), selected with the
    WORKER_LLM_BASE_URL environment variable. The API key is optional (WORKER_LLM_API_KEY)."""

    provider = "custom"
    key_name = "WORKER_LLM_API_KEY"
    key_hint = "the environment"

    def __init__(self, settings: LlmSettings, api_key: Callable[[], str | None],
                 before_attempt: Callable[[], None] | None = None,
                 sleep: Callable[[float], None] = time.sleep, reasoning_effort: str | None = None) -> None:
        # Local servers usually need no key; the header is still sent, so pass a placeholder.
        super().__init__(settings, lambda: api_key() or "local", before_attempt, sleep)
        self.extra_body = {"reasoning_effort": reasoning_effort} if reasoning_effort else {}

