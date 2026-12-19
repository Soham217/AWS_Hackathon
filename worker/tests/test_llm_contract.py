"""Cross-language contract: the same vectors are read by backend/test/unit/llmContract.test.ts. Both adapters
must turn the same request shape into the same normalised output. No provider is involved or mocked."""

from __future__ import annotations

import base64
import json
from pathlib import Path

import pytest

from safehaven_worker.llm.normalise import chat_messages, extract_json, structured_system_prompt
from safehaven_worker.llm.sanitise import sanitise
from safehaven_worker.llm.types import LlmImage, LlmOutputError

FIXTURE = Path(__file__).resolve().parents[2] / "backend" / "test" / "fixtures" / "llm-contract.json"
CONTRACT = json.loads(FIXTURE.read_text(encoding="utf-8"))


@pytest.mark.parametrize("case", CONTRACT["structuredSystemPrompt"], ids=lambda c: c["name"])
def test_structured_system_prompt(case):
    assert structured_system_prompt(case["systemPrompt"], case["jsonSchema"]) == case["expected"]


@pytest.mark.parametrize("case", CONTRACT["chatMessages"], ids=lambda c: c["name"])
def test_chat_messages(case):
    images = [LlmImage(base64.b64decode(i["base64"]), i["mime"]) for i in case["images"]]
    assert chat_messages(case["systemPrompt"], case["userText"], images) == case["expected"]


@pytest.mark.parametrize("case", CONTRACT["extractJson"], ids=lambda c: c["name"])
def test_extract_json(case):
    if "expectedError" in case:
        with pytest.raises(LlmOutputError) as caught:
            extract_json(case["raw"], case.get("finishReason"))
        assert caught.value.kind == case["expectedError"]
    else:
        assert extract_json(case["raw"], case.get("finishReason")) == case["expected"]


@pytest.mark.parametrize("case", CONTRACT["sanitise"], ids=lambda c: c["name"])
def test_sanitise(case):
    assert sanitise(case["message"], case["secrets"]) == case["expected"]


def test_non_finite_numbers_are_not_json():
    with pytest.raises(LlmOutputError):
        extract_json('{"a": NaN}')
