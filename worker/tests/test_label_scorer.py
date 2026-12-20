"""AWS-only label fallback: Rekognition labels + dominant colours, no external model."""
import cv2
import numpy as np

from safehaven_worker.label_scorer import AwsLabelScorer


class FakeRekognition:
    def __init__(self, labels):
        self.labels = labels
        self.calls = []

    def detect_labels(self, **kwargs):
        self.calls.append(kwargs)
        return {"Labels": [{"Name": name, "Confidence": 95} for name in self.labels]}


def _jpeg(colour_bgr):
    image = np.zeros((200, 120, 3), np.uint8)
    image[:, :] = colour_bgr
    ok, encoded = cv2.imencode(".jpg", image)
    assert ok
    return encoded.tobytes()


def test_matching_label_and_colour_scores_high():
    rek = FakeRekognition(["Person", "Jacket"])
    result = AwsLabelScorer(rek).score(_jpeg((0, 0, 255)), {"clothing": [{"item": "jacket", "colour": "red"}]})
    assert result.score == 100.0
    assert result.attributes[0].match is True
    assert "Rekognition labels" in result.reasoning
    # The crop was upscaled before it was sent.
    assert len(rek.calls) == 1
    assert rek.calls[0]["Image"]["Bytes"]


def test_no_labels_is_unknown_not_a_match():
    result = AwsLabelScorer(FakeRekognition([])).score(_jpeg((255, 0, 0)), {"clothing": [{"item": "jacket", "colour": "red"}]})
    assert result.score == 0.0
    assert result.attributes[0].match == "unknown"


def test_backpack_needs_its_label():
    rek = FakeRekognition(["Person", "Backpack"])
    result = AwsLabelScorer(rek).score(_jpeg((0, 255, 0)), {"clothing": [], "backpack": {"present": True, "colour": "blue"}})
    assert result.attributes[0].name == "backpack"
    assert result.attributes[0].match is True


class BrokenLlm:
    def generate_structured(self, **kwargs):
        from safehaven_worker.llm import LlmProviderError

        raise LlmProviderError("bedrock is blocked", "bedrock", True)


def test_description_scorer_uses_the_fallback_when_the_model_fails():
    from safehaven_worker.scorer import DescriptionScorer

    scorer = DescriptionScorer(BrokenLlm(), fallback=AwsLabelScorer(FakeRekognition(["Person", "Jacket"])))
    result = scorer.score(_jpeg((0, 0, 255)), {"clothing": [{"item": "jacket", "colour": "red"}]})
    assert result.score == 100.0


def test_description_scorer_still_raises_without_a_fallback():
    import pytest

    from safehaven_worker.llm import LlmProviderError
    from safehaven_worker.scorer import DescriptionScorer

    with pytest.raises(LlmProviderError):
        DescriptionScorer(BrokenLlm()).score(_jpeg((0, 0, 255)), {"clothing": [{"item": "jacket", "colour": "red"}]})
