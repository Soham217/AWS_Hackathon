import json

import pytest
from botocore.exceptions import ClientError

from safehaven_worker.config import ConfigError, parse_config
from safehaven_worker.detector import person_boxes_from_response
from safehaven_worker.resilience import CallBudgetExceeded, CallLimiter, call_with_retry
from safehaven_worker.scorer import ScoreFormatError, parse_score, portfolio_for_prompt

GOOD = {
    "score": 82,
    "attributes": [
        {"name": "jacket colour", "expected": "navy", "observed": "dark blue jacket", "match": True},
        {"name": "backpack", "expected": "red backpack", "observed": "not visible", "match": "unknown"},
        {"name": "hair", "expected": "short", "observed": "long", "match": False},
    ],
    "reasoning": "Jacket matches; backpack hidden.",
}


class TestParseScore:
    def test_valid_output(self):
        r = parse_score(json.dumps(GOOD))
        assert r.score == 82 and len(r.attributes) == 3
        assert [a.match for a in r.attributes] == [True, "unknown", False]

    def test_accepts_a_json_code_fence(self):
        assert parse_score("```json\n" + json.dumps(GOOD) + "\n```").score == 82

    @pytest.mark.parametrize("mutate", [
        lambda d: d.pop("reasoning"),
        lambda d: d.update(extra=1),
        lambda d: d.update(score=101),
        lambda d: d.update(score=-1),
        lambda d: d.update(score="80"),
        lambda d: d.update(score=True),
        lambda d: d.update(attributes=[]),
        lambda d: d.update(reasoning="  "),
        lambda d: d["attributes"][0].update(match="yes"),
        lambda d: d["attributes"][0].update(match=None),
        lambda d: d["attributes"][0].pop("observed"),
        lambda d: d["attributes"][0].update(name=""),
    ])
    def test_rejects_off_schema_output(self, mutate):
        data = json.loads(json.dumps(GOOD))
        mutate(data)
        with pytest.raises(ScoreFormatError):
            parse_score(json.dumps(data))

    @pytest.mark.parametrize("text", ["not json", "[]", "null", ""])
    def test_rejects_non_object(self, text):
        with pytest.raises(ScoreFormatError):
            parse_score(text)


def test_portfolio_prompt_omits_the_original_free_text():
    s = portfolio_for_prompt({"originalText": "Aarav, 6, red hat", "language": "en", "jacketColour": "navy"})
    assert "Aarav" not in s and json.loads(s) == {"jacketColour": "navy"}


def test_person_boxes_only_from_person_label_above_confidence():
    resp = {"Labels": [
        {"Name": "Person", "Instances": [
            {"BoundingBox": {"Left": .1, "Top": .2, "Width": .3, "Height": .4}, "Confidence": 90},
            {"BoundingBox": {"Left": .5, "Top": .5, "Width": .1, "Height": .1}, "Confidence": 30},
        ]},
        {"Name": "Car", "Instances": [{"BoundingBox": {"Left": 0, "Top": 0, "Width": 1, "Height": 1}, "Confidence": 99}]},
    ]}
    assert person_boxes_from_response(resp, 60) == [(.1, .2, .3, .4)]


class TestCallLimiter:
    def test_cap_per_minute_and_window_slides(self):
        now = [0.0]
        lim = CallLimiter("x", 3, clock=lambda: now[0])
        for _ in range(3):
            lim.acquire()
        with pytest.raises(CallBudgetExceeded):
            lim.acquire()
        now[0] = 60.0
        lim.acquire()
        assert lim.used() == 1


def throttle():
    return ClientError({"Error": {"Code": "ThrottlingException", "Message": "slow down"}}, "Converse")


class TestRetry:
    def test_retries_throttling_with_backoff_then_succeeds(self):
        calls, sleeps = [], []

        def fn():
            calls.append(1)
            if len(calls) < 3:
                raise throttle()
            return "ok"

        lim = CallLimiter("x", 100)
        assert call_with_retry(fn, lim, 4, sleeps.append) == "ok"
        assert len(calls) == 3 and len(sleeps) == 2 and lim.used() == 3  # retries count against the cap

    def test_bounded_retries(self):
        calls = []

        def fn():
            calls.append(1)
            raise throttle()

        with pytest.raises(ClientError):
            call_with_retry(fn, CallLimiter("x", 100), 2, lambda s: None)
        assert len(calls) == 3

    def test_other_errors_are_not_retried(self):
        calls = []

        def fn():
            calls.append(1)
            raise ClientError({"Error": {"Code": "ValidationException", "Message": "Operation not allowed"}}, "Converse")

        with pytest.raises(ClientError):
            call_with_retry(fn, CallLimiter("x", 100), 4, lambda s: None)
        assert len(calls) == 1

    def test_cap_stops_retrying(self):
        def fn():
            raise throttle()

        with pytest.raises(CallBudgetExceeded):
            call_with_retry(fn, CallLimiter("x", 2), 10, lambda s: None)


class TestConfig:
    def test_real_config_loads(self, cfg):
        assert cfg.match.window_size == 5 and cfg.limits.max_bedrock_calls_per_minute > 0

    def test_empty_video_path_refuses_to_start(self, cfg):
        import dataclasses

        with pytest.raises(ConfigError, match="video.path"):
            dataclasses.replace(cfg, video_path="").resolve_video_path()

    def test_missing_key_is_reported(self):
        aws = json.loads(open_config("aws.json"))
        det = json.loads(open_config("detection.json"))
        del det["worker"]["maxRetries"]
        from pathlib import Path
        with pytest.raises(ConfigError, match="worker.maxRetries"):
            parse_config(aws, det, Path("."))


def open_config(name):
    from safehaven_worker.config import config_dir
    return (config_dir() / name).read_text(encoding="utf-8-sig")
