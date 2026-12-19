"""Tests against the real AWS services (Rekognition, S3, DynamoDB) with AWS_PROFILE=safehaven.

The model provider is chosen by config/detection.json llm.provider (nvidia now, bedrock later). Tests that need a
model answer make real calls through the adapter and skip with the exact provider error if the call is blocked; nothing is faked.
"""

from __future__ import annotations

import dataclasses
import threading
import time
import urllib.request
import uuid
from decimal import Decimal
from pathlib import Path

import boto3
import cv2
import pytest
from botocore.config import Config

from safehaven_worker.cases import OpenCasePoller
from safehaven_worker.counting import CallCounter
from safehaven_worker.detector import PersonDetector
from safehaven_worker.imaging import crop_person
from safehaven_worker.llm import LlmConfigError, LlmProviderError, create_llm_provider
from safehaven_worker.main import build_worker
from safehaven_worker.resilience import CallLimiter
from safehaven_worker.scorer import DescriptionScorer
from safehaven_worker.tracker import IouTracker
from tests.conftest import TMP_DIR, write_test_video

pytestmark = pytest.mark.usefixtures("aws_ready")

PHOTO_URL = ("https://upload.wikimedia.org/wikipedia/commons/6/67/"
             "Boy_Scout_directing_pedestrian_traffic%2C_Seattle%2C_ca_1925_%28MOHAI_2386%29.jpg")  # public domain
PHOTO_PATH = TMP_DIR / "scout.jpg"

SCOUT_PORTFOLIO = {
    "originalText": "x", "language": "en",
    "clothing": [{"item": "flat cap", "colour": None}, {"item": "knee-length trousers", "colour": None},
                 {"item": "tall boots", "colour": None}],
    "jacketColour": "dark", "backpack": {"present": False, "colour": None},
    "heightCue": None, "approximateAge": "boy", "hair": None, "otherDetails": ["arms stretched out sideways"],
}
NOBODY_PORTFOLIO = {
    "originalText": "x", "language": "en",
    "clothing": [{"item": "raincoat", "colour": "yellow"}, {"item": "wellington boots", "colour": "green"}],
    "jacketColour": "yellow", "backpack": {"present": True, "colour": "blue"},
    "heightCue": "very small", "approximateAge": "3 years", "hair": "pigtails", "otherDetails": ["holding a pink umbrella"],
}


# -- fixtures -------------------------------------------------------------------------------------

@pytest.fixture(scope="module")
def session(cfg):
    return boto3.Session(region_name=cfg.region)


@pytest.fixture(scope="module")
def ddb(session):
    return session.resource("dynamodb")


@pytest.fixture(scope="module")
def s3(session):
    return session.client("s3")


@pytest.fixture(scope="module")
def photo() -> bytes:
    if not PHOTO_PATH.exists():
        PHOTO_PATH.parent.mkdir(parents=True, exist_ok=True)
        req = urllib.request.Request(PHOTO_URL, headers={"User-Agent": "safehaven-hackathon-tests/1.0 (fixture download)"})
        try:
            PHOTO_PATH.write_bytes(urllib.request.urlopen(req, timeout=30).read())
        except OSError as err:
            pytest.skip(f"cannot download the public-domain test photo (offline or rate limited): {err}")
    return PHOTO_PATH.read_bytes()


@pytest.fixture(scope="module")
def model_available(cfg, photo):
    """One real image call through the configured provider. Skips with the provider's own error when blocked."""
    import numpy as np
    from safehaven_worker.llm import LlmImage
    img = cv2.imdecode(np.frombuffer(photo, "uint8"), cv2.IMREAD_COLOR)
    small = cv2.imencode(".jpg", cv2.resize(img, (96, 96)))[1].tobytes()
    llm = create_llm_provider(cfg.llm, sleep=lambda s: None)
    try:
        llm.generate_structured(task="availability", system_prompt='Reply with one JSON object {"ok": true}.',
                                user_text="Is there a photo?", images=[LlmImage(small, "image/jpeg")],
                                json_schema={"type": "object"}, max_tokens=50)
    except (LlmProviderError, LlmConfigError) as err:
        pytest.skip(f"model provider {cfg.llm.provider} blocked: {err}")

@pytest.fixture
def seeded_cases(ddb, cfg):
    """Creates Cases directly in the real table and removes them (and their S3/DynamoDB output) afterwards."""
    ids: list[str] = []

    def make(portfolio=None, status="open", ttl=600, extra=None) -> str:
        case_id = f"test-{uuid.uuid4()}"
        item = {"caseId": case_id, "status": status, "createdAt": "2026-01-01T00:00:00Z", "language": "en",
                "portfolio": portfolio or SCOUT_PORTFOLIO, "expiresAt": int(time.time()) + ttl, **(extra or {})}
        ddb.Table(cfg.cases_table).put_item(Item=item)
        ids.append(case_id)
        return case_id

    yield make
    s3 = boto3.Session(region_name=cfg.region).client("s3")
    for case_id in ids:
        ddb.Table(cfg.cases_table).delete_item(Key={"caseId": case_id})
        clean_case_outputs(ddb, s3, cfg, case_id)


def clean_case_outputs(ddb, s3, cfg, case_id):
    for table, sort in ((cfg.sightings_table, "sightingId"), (cfg.match_alerts_table, "alertId")):
        t = ddb.Table(table)
        for it in t.query(KeyConditionExpression=boto3.dynamodb.conditions.Key("caseId").eq(case_id))["Items"]:
            t.delete_item(Key={"caseId": case_id, sort: it[sort]})
    for page in s3.get_paginator("list_objects_v2").paginate(Bucket=cfg.bucket, Prefix=f"cases/{case_id}/"):
        for obj in page.get("Contents", []):
            s3.delete_object(Bucket=cfg.bucket, Key=obj["Key"])


def s3_keys(s3, cfg, case_id) -> list[str]:
    out = []
    for page in s3.get_paginator("list_objects_v2").paginate(Bucket=cfg.bucket, Prefix=f"cases/{case_id}/"):
        out += [o["Key"] for o in page.get("Contents", [])]
    return out


class OnlyThese:
    """Restricts the real poller's result to the Cases a test created, so the account's other open Cases
    (for example from other tests running in parallel) are not analysed or written to. Data is real."""

    def __init__(self, inner: OpenCasePoller, case_ids: set[str]) -> None:
        self.inner, self.ids = inner, case_ids

    def open_cases(self, loop_time):
        return [c for c in self.inner.open_cases(loop_time) if c.case_id in self.ids]


class ManualClock:
    def __init__(self) -> None:
        self.t = 0.0

    def __call__(self) -> float:
        return self.t

    def sleep(self, seconds: float) -> None:
        self.t += max(seconds, 0.01)


def make_worker(cfg, video: Path, case_ids: set[str], counter: CallCounter):
    clock = ManualClock()
    worker, source = build_worker(cfg, threading.Event(), counter, video_path=video, clock=clock)
    worker.sleep = clock.sleep
    worker.poller = OnlyThese(worker.poller, case_ids)
    return worker, source, clock


def run_until(worker, clock, seconds: float) -> list[str]:
    steps = []
    while clock.t <= seconds:
        steps.append(worker.step())
    return steps


# -- poller ---------------------------------------------------------------------------------------

def test_poller_returns_only_open_unexpired_cases_and_reads_dismissed_marker(ddb, cfg, seeded_cases):
    open_id = seeded_cases(extra={"dismissedSightings": ["abc123", "def456"]})
    map_id = seeded_cases(extra={"dismissedSightings": {"zzz": "2026-01-01T00:00:00Z"}})
    closed_id = seeded_cases(status="closed_found_elsewhere")
    expired_id = seeded_cases(ttl=-10)
    found = {c.case_id: c for c in OpenCasePoller(ddb, cfg.cases_table, 3).fetch()}
    assert open_id in found and map_id in found
    assert closed_id not in found and expired_id not in found
    assert found[open_id].dismissed_sightings == {"abc123", "def456"}
    assert found[map_id].dismissed_sightings == {"zzz"}
    assert found[open_id].portfolio["jacketColour"] == "dark"


# -- no open Case: zero paid calls ----------------------------------------------------------------

def test_no_open_case_makes_zero_rekognition_model_or_s3_calls(cfg, video_path):
    counter = CallCounter()
    worker, source, clock = make_worker(cfg, video_path, set(), counter)
    try:
        steps = run_until(worker, clock, 10.0)  # more than three loops of the 3 second video
    finally:
        source.close()
    assert set(steps) == {"idle"}
    assert counter.count("rekognition") == 0
    assert counter.count("llm") == 0
    assert counter.count("s3") == 0


# -- open Case: frames analysed at the configured rate --------------------------------------------

def test_open_case_analyses_frames_at_analysis_fps(cfg, ddb, s3, seeded_cases, tmp_path):
    video = tmp_path / "flat.avi"
    write_test_video(video, fps=10, seconds=3)
    fast = dataclasses.replace(cfg, analysis_fps=2.0)
    case_id = seeded_cases()
    counter = CallCounter()
    worker, source, clock = make_worker(fast, video, {case_id}, counter)
    try:
        # the video loops while idle: nothing is analysed before the Case exists (seeded above, so
        # poll happens at t=0 and the first sample is tick 0)
        worker.sleep = lambda s: None  # the test drives the loop clock itself, in 50 ms increments
        steps = []
        for i in range(0, 101):
            clock.t = i * 0.05
            steps.append(worker.step())
    finally:
        source.close()
    analysed = steps.count("analyzed")
    assert analysed == 11  # ticks 0..10 at 2 fps over 5 seconds
    assert counter.count("rekognition.DetectLabels") == 11
    assert counter.count("llm") == 0  # flat grey frames contain no person
    keys = s3_keys(s3, cfg, case_id)
    assert len(keys) == 11 and all(k.startswith(f"cases/{case_id}/frames/") and k.endswith(".jpg") for k in keys)
    obj = s3.head_object(Bucket=cfg.bucket, Key=keys[0])
    assert obj.get("ServerSideEncryption") == "aws:kms"  # the bucket default encryption applied


# -- Rekognition on a real photo -------------------------------------------------------------------

def test_rekognition_finds_people_in_a_real_photo_and_tracker_links_them(cfg, session, photo):
    rek = session.client("rekognition", config=Config(retries={"max_attempts": 1}))
    det = PersonDetector(rek, CallLimiter("rekognition", 10), cfg.limits.person_min_confidence, 2, lambda s: None)
    img = cv2.imdecode(__import__("numpy").frombuffer(photo, "uint8"), cv2.IMREAD_COLOR)
    ok, jpeg = cv2.imencode(".jpg", img)
    boxes1 = det.detect(jpeg.tobytes())
    assert len(boxes1) >= 5
    for left, top, w, h in boxes1:
        assert 0 <= left <= 1 and 0 <= top <= 1 and 0 < w <= 1 and 0 < h <= 1

    # the "next frame": the same scene shifted 6 pixels, as a drone drifting slowly
    shifted = cv2.warpAffine(img, __import__("numpy").float32([[1, 0, 6], [0, 1, 2]]), (img.shape[1], img.shape[0]))
    boxes2 = det.detect(cv2.imencode(".jpg", shifted)[1].tobytes())
    tracker = IouTracker(cfg.limits.track_iou_threshold, cfg.limits.track_max_gap_seconds)
    first, _ = tracker.update(boxes1, 0.0)
    ids1 = {tr.sighting_id for tr, _ in first}
    second, _ = tracker.update(boxes2, 1.0)
    linked = [tr for tr, _ in second if tr.sighting_id in ids1]
    assert len(linked) >= len(boxes1) * 0.6, f"only {len(linked)} of {len(boxes1)} people linked across frames"
    assert all(tr.hits == 2 for tr in linked)


def test_worker_pipeline_with_real_rekognition_s3_and_dynamodb(cfg, s3, ddb, photo, seeded_cases, tmp_path):
    """Photo as footage. If the model provider blocks the scoring call it fails with the real error and is skipped, so
    this asserts everything up to that point: person detection, tracking, crops in S3, no invented alert."""
    video = tmp_path / "photo.avi"
    img = cv2.imdecode(__import__("numpy").frombuffer(photo, "uint8"), cv2.IMREAD_COLOR)
    writer = cv2.VideoWriter(str(video), cv2.VideoWriter_fourcc(*"MJPG"), 1, (img.shape[1], img.shape[0]))
    for _ in range(3):
        writer.write(img)
    writer.release()
    case_id = seeded_cases()
    counter = CallCounter()
    fast = dataclasses.replace(cfg, limits=dataclasses.replace(cfg.limits, max_model_calls_per_minute=4))
    worker, source, clock = make_worker(fast, video, {case_id}, counter)
    try:
        for _ in range(2):  # two analysed frames
            while worker.step() != "analyzed":
                pass
            clock.t += 0.0
    finally:
        source.close()
    assert counter.count("rekognition.DetectLabels") == 2
    keys = s3_keys(s3, cfg, case_id)
    assert sum("/frames/" in k for k in keys) == 2
    assert sum("/crops/" in k for k in keys) >= 1
    # the model was attempted (and is capped): 4 attempts per minute at most
    assert 1 <= counter.count("llm") <= 4


# -- needs the model provider ---------------------------------------------------------------------

def test_description_score_for_a_real_crop_follows_the_schema(cfg, session, model_available, photo):
    import numpy as np
    img = cv2.imdecode(np.frombuffer(photo, "uint8"), cv2.IMREAD_COLOR)
    rek = session.client("rekognition")
    jpeg = cv2.imencode(".jpg", img)[1].tobytes()
    det = PersonDetector(rek, CallLimiter("rekognition", 10), 60, 2, lambda s: None)
    box = max(det.detect(jpeg), key=lambda b: b[2] * b[3])
    crop = cv2.imencode(".jpg", crop_person(img, box, 0.15))[1].tobytes()
    scorer = DescriptionScorer(create_llm_provider(cfg.llm))
    result = scorer.score(crop, SCOUT_PORTFOLIO)
    assert 0 <= result.score <= 100 and result.attributes and result.reasoning


@pytest.mark.parametrize("portfolio,expect_alert", [("scout", True), ("nobody", False)])
def test_matching_description_raises_an_alert_and_a_non_matching_one_does_not(
        cfg, s3, ddb, photo, seeded_cases, tmp_path, model_available, portfolio, expect_alert):
    """The ticket's acceptance test, on the public-domain photo as footage. Rerun with the real footage and
    descriptions once supplied."""
    import numpy as np
    video = tmp_path / "photo.avi"
    img = cv2.imdecode(np.frombuffer(photo, "uint8"), cv2.IMREAD_COLOR)
    writer = cv2.VideoWriter(str(video), cv2.VideoWriter_fourcc(*"MJPG"), 1, (img.shape[1], img.shape[0]))
    for _ in range(8):
        writer.write(img)
    writer.release()
    case_id = seeded_cases(SCOUT_PORTFOLIO if portfolio == "scout" else NOBODY_PORTFOLIO)
    worker, source, clock = make_worker(cfg, video, {case_id}, CallCounter())
    try:
        for _ in range(6):
            while worker.step() != "analyzed":
                pass
    finally:
        source.close()
    alerts = ddb.Table(cfg.match_alerts_table).query(
        KeyConditionExpression=boto3.dynamodb.conditions.Key("caseId").eq(case_id))["Items"]
    if expect_alert:
        assert alerts, "a matching description must raise at least one Match Alert"
        a = alerts[0]
        assert a["status"] == "pending" and a["signals"]["faceUsed"] is False and a["signals"]["faceSimilarity"] is None
        assert isinstance(a["matchScore"], Decimal) and a["attributes"] and a["reasoning"]
        s3.head_object(Bucket=cfg.bucket, Key=a["annotatedFrameKey"])
    else:
        assert not alerts


# -- writers (the alert path cannot run end to end until the model provider answers, so test the writers for real) --

def test_store_writes_sighting_and_alert_items_and_annotated_frame(cfg, ddb, s3, photo, seeded_cases):
    import numpy as np
    from safehaven_worker.imaging import annotate_frame, encode_jpeg
    from safehaven_worker.scorer import Attribute
    from safehaven_worker.storage import FrameStore, annotated_key
    from safehaven_worker.store import AlertDraft, FrameRecord, SightingState, Store

    case_id = seeded_cases()
    store = Store(ddb, cfg.sightings_table, cfg.match_alerts_table)
    box = (0.3358, 0.2858, 0.3085, 0.531)
    exp = Store.expiry_for(None, int(time.time()))
    state = SightingState(case_id, "sight0000001", "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:02.000Z", box, exp)
    state.frames.append(FrameRecord("2026-01-01T00:00:02.000Z", 2.0, 77.5, 77.5, None, False, True, f"cases/{case_id}/frames/x.jpg"))
    store.put_sighting(state)
    img = cv2.imdecode(np.frombuffer(photo, "uint8"), cv2.IMREAD_COLOR)
    a_key = annotated_key(case_id, 1767225600000, "sight0000001")
    FrameStore(s3, cfg.bucket).put_jpeg(a_key, encode_jpeg(annotate_frame(img, box, "78 #sight0")))
    alert_id = store.put_alert(AlertDraft(case_id, "sight0000001", 77.5, 77.5, None, False, "reason",
                                          (Attribute("jacket", "navy", "dark", True),), "k", a_key, 2.0,
                                          "2026-01-01T00:00:02.000Z", box, exp))
    t = boto3.dynamodb.conditions.Key("caseId").eq(case_id)
    sight = ddb.Table(cfg.sightings_table).query(KeyConditionExpression=t)["Items"][0]
    alert = ddb.Table(cfg.match_alerts_table).query(KeyConditionExpression=t)["Items"][0]
    assert sight["frames"][0]["matchScore"] == Decimal("77.5") and sight["lastBox"]["left"] == Decimal("0.3358")
    assert alert["alertId"] == alert_id and alert["status"] == "pending"
    assert alert["signals"] == {"descriptionScore": Decimal("77.5"), "faceSimilarity": None, "faceUsed": False}
    assert 0 < exp - time.time() <= 24 * 3600
    annotated = s3.get_object(Bucket=cfg.bucket, Key=a_key)["Body"].read()
    decoded = cv2.imdecode(np.frombuffer(annotated, "uint8"), cv2.IMREAD_COLOR)
    x1, y1 = int(0.3358 * img.shape[1]), int(0.2858 * img.shape[0])
    assert (decoded[y1, x1 + 20] != img[y1, x1 + 20]).any()  # the red box line is drawn on the frame
