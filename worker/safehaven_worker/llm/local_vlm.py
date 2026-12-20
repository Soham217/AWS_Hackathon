"""Local vision-language model (transformers): no API, no key, no network at inference time.

Selected with ``llm.provider: "local"`` plus a ``llm.local`` block in the worker config. The backend
cannot run it (the model is Python-only). The model is loaded on the first call, so importing this
module stays cheap; the weights are downloaded once by transformers and then cached.

Dependencies are not in ``requirements.txt`` (the cloud image does not need them): see
``requirements-local.txt``.
"""

from __future__ import annotations

import io
import time
from collections.abc import Callable, Sequence
from typing import Any

from .. import logging_util as lg
from .config import LlmSettings
from .normalise import clean_text, extract_json, structured_system_prompt
from .types import LlmConfigError, LlmImage, LlmOutputError

DEFAULT_LOCAL_MODEL = "HuggingFaceTB/SmolVLM-256M-Instruct"


class LocalVlmProvider:
    """Runs an image-text model in this process. Same narrow interface as the hosted providers."""

    provider = "local"

    def __init__(self, settings: LlmSettings,
                 before_attempt: Callable[[], None] | None = None,
                 sleep: Callable[[float], None] = time.sleep) -> None:
        self._s = settings
        self.model_id = settings.model_id or DEFAULT_LOCAL_MODEL
        self._before = before_attempt
        self._sleep = sleep
        self._processor: Any = None
        self._model: Any = None

    def _load(self) -> tuple[Any, Any]:
        if self._model is not None:
            return self._processor, self._model
        try:
            import torch
            from transformers import AutoModelForImageTextToText, AutoProcessor
        except ImportError as err:
            raise LlmConfigError("the local provider needs torch, transformers and pillow "
                                 "(pip install -r requirements-local.txt)") from err
        try:
            self._processor = AutoProcessor.from_pretrained(self.model_id)
            self._model = AutoModelForImageTextToText.from_pretrained(self.model_id, dtype=torch.float32)
            self._model.eval()
        except Exception as err:  # download or load failure: a config problem, not retried
            raise LlmConfigError(f"cannot load the local model {self.model_id}: {err}") from err
        lg.info("local model loaded", modelId=self.model_id)
        return self._processor, self._model

    def _generate(self, task: str, system: str | None, user_text: str, images: Sequence[LlmImage],
                  max_tokens: int, temperature: float | None) -> str:
        processor, model = self._load()
        import torch
        from PIL import Image

        content: list[dict[str, str]] = [{"type": "image"} for _ in images]
        content.append({"type": "text", "text": user_text})
        messages: list[dict[str, Any]] = []
        if system:
            messages.append({"role": "system", "content": [{"type": "text", "text": system}]})
        messages.append({"role": "user", "content": content})
        pil = [Image.open(io.BytesIO(i.bytes)).convert("RGB") for i in images]
        kwargs: dict[str, Any] = {}
        if pil:
            kwargs["images"] = pil
        if self._before is not None:
            self._before()
        started = time.monotonic()
        inputs = processor.apply_chat_template(messages, add_generation_prompt=True, tokenize=True,
                                               return_dict=True, return_tensors="pt", **kwargs)
        temp = self._s.temperature if temperature is None else temperature
        with torch.no_grad():
            out = model.generate(**inputs, max_new_tokens=max_tokens, do_sample=temp > 0,
                                 temperature=temp if temp > 0 else None)
        text = processor.batch_decode(out[:, inputs["input_ids"].shape[1]:], skip_special_tokens=True)[0]
        lg.info("llm call", provider="local", modelId=self.model_id, task=task,
                ms=round((time.monotonic() - started) * 1000))
        return text

    def generate_structured(self, *, task: str, system_prompt: str, user_text: str,
                            json_schema: dict[str, Any], max_tokens: int,
                            images: Sequence[LlmImage] = (), temperature: float | None = None) -> Any:
        text = self._generate(task, structured_system_prompt(system_prompt, json_schema), user_text, images,
                              max_tokens, temperature)
        return extract_json(text, None)

    def generate_text(self, *, task: str, user_text: str, max_tokens: int,
                      system_prompt: str | None = None, temperature: float | None = None) -> str:
        text = self._generate(task, system_prompt, user_text, (), max_tokens, temperature)
        out = clean_text(text)
        if not out:
            raise LlmOutputError("model returned no text", "empty")
        return out
