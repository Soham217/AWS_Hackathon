"""Face signal tests (ticket 07).

Unit tests use synthetic Rekognition-shaped input dicts for the pure quality gate (input data, not a stand-in
for the service). The ``aws`` tests call real Rekognition, S3 and DynamoDB with AWS_PROFILE=safehaven using
three US-government portraits (public domain, Wikimedia Commons) downloaded into ``worker/tmp`` (gitignored).
They skip with a message when offline. What they show is limited to these photos of adults; Rekognition is
less reliable on children.
"""

from __future__ import annotations

import dataclasses
import time
import urllib.request
import uuid
from pathlib import Path

import boto3
import cv2
import numpy as np
import pytest
from botocore.config import Config
from botocore.exceptions import ClientError

from safehaven_worker.cases import case_from_item
from safehaven_worker.config import FaceQualityConfig
from safehaven_worker.counting import CallCounter
from safehaven_worker.decision import MatchConfig, SignalInputs, is_pass, match_score
from safehaven_worker.face import (
    NO_FACE_SIGNAL,
    FaceSignal,
    assess_face_quality,
    collection_id_for,
    delete_case_face_collection,
    external_image_id,
    prepare_reference_jpeg,
)
from safehaven_worker.imaging import encode_jpeg
from safehaven_worker.resilience import CallLimiter
from tests.conftest import TMP_DIR

LIMITS = FaceQualityConfig(min_face_pixels=40, min_sharpness=40, min_brightness=30, max_pose_yaw=45,
                           min_confidence=90, crop_padding_fraction=0.25)


def face(width=0.2, height=0.2, confidence=99.0, sharpness=80.0, brightness=70.0, yaw=0.0) -> dict:
    return {"BoundingBox": {"Left": 0.4, "Top": 0.4, "Width": width, "Height": height}, "Confidence": confidence,
            "Quality": {"Sharpness": sharpness, "Brightness": brightness}, "Pose": {"Yaw": yaw, "Pitch": 0, "Roll": 0}}


# -- quality gate (pure) ----------------------------------------------------------------------------

class TestQualityGate:
    def test_good_face_is_usable(self):
        a = assess_face_quality([face()], 400, 400, LIMITS)
        assert a.usable and a.reason == "ok" and a.box is not None

    def test_no_face(self):
        assert not assess_face_quality([], 400, 400, LIMITS).usable

    @pytest.mark.parametrize("kwargs,reason", [
        (dict(width=0.09, height=0.09), "face too small"),  # 36 px on a 400 px crop
        (dict(width=0.5, height=0.09), "face too small"),  # shorter side counts
        (dict(confidence=89.9), "low detection confidence"),
        (dict(sharpness=39.9), "face not sharp enough"),
        (dict(brightness=29.9), "face too dark"),
        (dict(yaw=45.1), "head turned too far"),
        (dict(yaw=-60), "head turned too far"),
    ])
    def test_each_limit_rejects(self, kwargs, reason):
        a = assess_face_quality([face(**kwargs)], 400, 400, LIMITS)
        assert not a.usable and a.reason == reason

    @pytest.mark.parametrize("kwargs", [dict(width=0.1, height=0.1), dict(confidence=90), dict(sharpness=40),
                                        dict(brightness=30), dict(yaw=45), dict(yaw=-45)])
    def test_limits_are_inclusive(self, kwargs):
        assert assess_face_quality([face(**kwargs)], 400, 400, LIMITS).usable

    def test_largest_face_decides(self):
        small_bad, big_good = face(width=0.05, height=0.05), face(width=0.3, height=0.3)
        assert assess_face_quality([small_bad, big_good], 400, 400, LIMITS).usable
        big_blurry = face(width=0.3, height=0.3, sharpness=5)
        assert not assess_face_quality([big_blurry, face(width=0.2, height=0.2)], 400, 400, LIMITS).usable

    def test_pixels_use_each_axis_of_the_crop(self):
        wide = face(width=0.1, height=0.3)  # 0.1 * 800 = 80 px, 0.3 * 200 = 60 px
        assert assess_face_quality([wide], 800, 200, LIMITS).usable
        assert not assess_face_quality([wide], 300, 200, LIMITS).usable  # 30 px wide

    def test_config_changes_the_outcome(self):
        f = face(sharpness=50)
        assert assess_face_quality([f], 400, 400, LIMITS).usable
        assert not assess_face_quality([f], 400, 400, dataclasses.replace(LIMITS, min_sharpness=60)).usable

    def test_missing_attributes_are_not_usable(self):
        f = face()
        del f["Quality"]
        assert not assess_face_quality([f], 400, 400, LIMITS).usable


# -- face signal through the pure match decision ----------------------------------------------------

def decision_cfg(**over) -> MatchConfig:
    base = dict(weight_face=0.6, weight_description=0.4, match_threshold=70, min_face_similarity=80,
                window_size=5, required_passes=3)
    base.update(over)
    return MatchConfig(**base)


class TestFaceSignalInDecision:
    def test_no_photo_scores_on_description_alone(self):
        r = match_score(SignalInputs(60, NO_FACE_SIGNAL.similarity, NO_FACE_SIGNAL.usable), decision_cfg())
        assert (r.match_score, r.face_used) == (60, False)

    def test_no_usable_face_drops_even_a_high_similarity(self):
        r = match_score(SignalInputs(60, 99.0, False), decision_cfg())
        assert (r.match_score, r.face_used) == (60, False)

    def test_below_min_face_similarity_drops_the_face_but_keeps_the_raw_value_out_of_the_score(self):
        r = match_score(SignalInputs(60, 79.9, True), decision_cfg())
        assert (r.match_score, r.face_used) == (60, False)

    def test_usable_face_blends(self):
        r = match_score(SignalInputs(60, 95.0, True), decision_cfg())
        assert r.face_used and r.match_score == pytest.approx(0.6 * 95 + 0.4 * 60)

    def test_weights_change_the_outcome(self):
        inputs = SignalInputs(50, 90.0, True)
        face_heavy = match_score(inputs, decision_cfg(weight_face=0.8, weight_description=0.2))
        desc_heavy = match_score(inputs, decision_cfg(weight_face=0.2, weight_description=0.8))
        assert face_heavy.match_score == pytest.approx(82) and desc_heavy.match_score == pytest.approx(58)
        assert is_pass(face_heavy.match_score, decision_cfg()) and not is_pass(desc_heavy.match_score, decision_cfg())

    def test_min_face_similarity_changes_the_outcome(self):
        inputs = SignalInputs(40, 85.0, True)
        used = match_score(inputs, decision_cfg(min_face_similarity=80))
        dropped = match_score(inputs, decision_cfg(min_face_similarity=90))
        assert used.face_used and used.match_score == pytest.approx(67)
        assert not dropped.face_used and dropped.match_score == 40

    def test_a_good_face_can_lift_a_weak_description_over_the_threshold(self):
        with_face = match_score(SignalInputs(50, 98.0, True), decision_cfg())
        assert is_pass(with_face.match_score, decision_cfg()) and not is_pass(50, decision_cfg())


# -- small helpers ------------------------------------------------------------------------------------

def test_external_image_id_is_rekognition_safe():
    ext = external_image_id("cases/abc-123/reference/0")
    assert ext == "cases:abc-123:reference:0"
    import re
    assert re.fullmatch(r"[a-zA-Z0-9_.\-:]+", ext)


def test_collection_id_uses_the_configured_prefix():
    assert collection_id_for("safehaven-", "abc") == "safehaven-abc"


def test_open_case_reads_photo_and_face_fields():
    base = {"caseId": "c1", "portfolio": {}, "expiresAt": 1}
    plain = case_from_item(base)
    assert plain.photo_keys == () and plain.face_collection_id is None and plain.reference_face_count == 0
    full = case_from_item({**base, "photoKeys": ["cases/c1/reference/0"], "faceCollectionId": "safehaven-c1",
                           "referenceFaceCount": 2})
    assert full.photo_keys == ("cases/c1/reference/0",) and full.face_collection_id == "safehaven-c1"
    assert full.reference_face_count == 2


def test_reference_jpeg_is_reencoded_and_garbage_is_rejected():
    img = np.full((50, 60, 3), 120, np.uint8)
    ok, png = cv2.imencode(".png", img)
    assert ok
    out = prepare_reference_jpeg(png.tobytes())
    assert out is not None and out[:2] == b"\xff\xd8"
    assert prepare_reference_jpeg(b"not an image") is None


def test_config_loads_face_settings(cfg):
    assert cfg.face_quality.min_confidence == 90 and cfg.face_quality.min_face_pixels == 40
    assert cfg.limits.max_face_calls_per_minute >= 1 and cfg.collection_prefix == "safehaven-"


# -- real Rekognition, S3 and DynamoDB -------------------------------------------------------------------

PHOTOS = {  # US government official portraits, public domain (Wikimedia Commons); width 800 via Special:FilePath
    "person_a": "President_Barack_Obama.jpg",
    "person_a_other": "Official_portrait_of_Barack_Obama.jpg",
    "person_b": "George-W-Bush.jpeg",
}


def _download(name: str) -> bytes:
    path = TMP_DIR / f"face-{name}.jpg"
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        url = f"https://commons.wikimedia.org/wiki/Special:FilePath/{name}?width=800"
        req = urllib.request.Request(url, headers={"User-Agent": "safehaven-hackathon-tests/1.0 (fixture download)"})
        try:
            path.write_bytes(urllib.request.urlopen(req, timeout=30).read())
        except OSError as err:
            pytest.skip(f"cannot download the public-domain face photo {name} (offline or rate limited): {err}")
    return path.read_bytes()


@pytest.fixture(scope="module")
def photos() -> dict[str, bytes]:
    return {k: _download(v) for k, v in PHOTOS.items()}


@pytest.fixture(scope="module")
def clients(cfg):
    session = boto3.Session(region_name=cfg.region)
    counter = CallCounter()
    rek = counter.attach(session.client("rekognition", config=Config(retries={"max_attempts": 1})))
    return {"rek": rek, "s3": session.client("s3"), "ddb": session.resource("dynamodb"), "counter": counter}


@pytest.fixture
def make_case(cfg, clients):
    """Creates a real open Case item (and uploads reference photos); removes S3, DynamoDB and collections after."""
    made: list[str] = []

    def make(photo_bytes: list[bytes]) -> str:
        case_id = f"test-{uuid.uuid4()}"
        keys = []
        for i, data in enumerate(photo_bytes):
            key = f"cases/{case_id}/reference/{i}"
            clients["s3"].put_object(Bucket=cfg.bucket, Key=key, Body=data, ContentType="image/jpeg")
            keys.append(key)
        item = {"caseId": case_id, "status": "open", "createdAt": "2026-01-01T00:00:00Z", "language": "en",
                "portfolio": {}, "expiresAt": int(time.time()) + 600}
        if keys:
            item["photoKeys"] = keys
        clients["ddb"].Table(cfg.cases_table).put_item(Item=item)
        made.append(case_id)
        return case_id

    yield make
    for case_id in made:
        clients["ddb"].Table(cfg.cases_table).delete_item(Key={"caseId": case_id})
        delete_case_face_collection(case_id, clients["rek"], cfg.collection_prefix)
        for page in clients["s3"].get_paginator("list_objects_v2").paginate(Bucket=cfg.bucket, Prefix=f"cases/{case_id}/"):
            for obj in page.get("Contents", []):
                clients["s3"].delete_object(Bucket=cfg.bucket, Key=obj["Key"])


def case_item(cfg, clients, case_id) -> dict:
    return clients["ddb"].Table(cfg.cases_table).get_item(Key={"caseId": case_id}, ConsistentRead=True)["Item"]


def open_case(cfg, clients, case_id):
    return case_from_item(case_item(cfg, clients, case_id))


def make_signal(cfg, clients, limit=200) -> FaceSignal:
    return FaceSignal(cfg, clients["rek"], clients["s3"], clients["ddb"].Table(cfg.cases_table),
                      CallLimiter("rekognition-faces", limit), lambda s: None)


@pytest.mark.aws
@pytest.mark.usefixtures("aws_ready")
class TestRealRekognition:
    def test_reference_faces_are_indexed_recorded_and_idempotent(self, cfg, clients, photos, make_case):
        case_id = make_case([photos["person_a"]])
        signal = make_signal(cfg, clients)
        ref = signal.reference_faces(open_case(cfg, clients, case_id))
        assert ref is not None and ref.collection_id == f"safehaven-{case_id}" and ref.face_count == 1
        item = case_item(cfg, clients, case_id)
        assert item["faceCollectionId"] == ref.collection_id and item["referenceFaceCount"] == 1
        faces = clients["rek"].list_faces(CollectionId=ref.collection_id)["Faces"]
        assert [f["ExternalImageId"] for f in faces] == [f"cases:{case_id}:reference:0"]

        # a restarted worker that did not see the recorded fields (crash before the Case update) re-checks
        # the collection and indexes nothing twice
        again = make_signal(cfg, clients).reference_faces(case_from_item({**item, "faceCollectionId": None,
                                                                          "referenceFaceCount": 0}))
        assert again is not None and again.face_count == 1
        assert len(clients["rek"].list_faces(CollectionId=ref.collection_id)["Faces"]) == 1
        # a restarted worker that reads the recorded fields makes no Rekognition call at all
        before = clients["counter"].count("rekognition")
        recorded = make_signal(cfg, clients).reference_faces(open_case(cfg, clients, case_id))
        assert recorded is not None and recorded.face_count == 1
        assert clients["counter"].count("rekognition") == before

    def test_same_person_scores_high_and_a_different_person_clearly_lower(self, cfg, clients, photos, make_case):
        case_id = make_case([photos["person_a"]])
        signal = make_signal(cfg, clients)
        case = open_case(cfg, clients, case_id)
        other_photo_same_person = signal.face_signal(case, photos["person_a_other"])
        different_person = signal.face_signal(case, photos["person_b"])
        assert other_photo_same_person.usable and different_person.usable
        assert other_photo_same_person.similarity is not None and other_photo_same_person.similarity >= 90
        assert different_person.similarity is not None and different_person.similarity <= 50
        assert other_photo_same_person.similarity - different_person.similarity >= 40

    def test_a_scaled_and_cropped_view_of_the_same_photo_still_matches(self, cfg, clients, photos, make_case):
        case_id = make_case([photos["person_a"]])
        img = cv2.imdecode(np.frombuffer(photos["person_a"], np.uint8), cv2.IMREAD_COLOR)
        h, w = img.shape[:2]
        crop = img[: int(h * 0.7), int(w * 0.1): int(w * 0.9)]
        crop = cv2.resize(crop, None, fx=0.6, fy=0.6, interpolation=cv2.INTER_AREA)
        result = make_signal(cfg, clients).face_signal(open_case(cfg, clients, case_id), encode_jpeg(crop))
        assert result.usable and result.similarity is not None and result.similarity >= 90

    def test_several_reference_photos_go_into_one_collection(self, cfg, clients, photos, make_case):
        case_id = make_case([photos["person_a"], photos["person_b"]])
        ref = make_signal(cfg, clients).reference_faces(open_case(cfg, clients, case_id))
        assert ref is not None and ref.face_count == 2
        keys = {f["ExternalImageId"] for f in clients["rek"].list_faces(CollectionId=ref.collection_id)["Faces"]}
        assert keys == {f"cases:{case_id}:reference:0", f"cases:{case_id}:reference:1"}

    def test_tiny_blurred_crop_is_rejected_before_any_comparison(self, cfg, clients, photos, make_case):
        case_id = make_case([photos["person_a"]])
        img = cv2.imdecode(np.frombuffer(photos["person_a_other"], np.uint8), cv2.IMREAD_COLOR)
        h, w = img.shape[:2]
        head = img[int(h * 0.05): int(h * 0.45), int(w * 0.3): int(w * 0.7)]
        tiny = cv2.GaussianBlur(cv2.resize(head, (36, 40), interpolation=cv2.INTER_AREA), (5, 5), 0)
        blurred = cv2.GaussianBlur(cv2.resize(head, (160, 180)), (0, 0), 12)
        signal = make_signal(cfg, clients)
        case = open_case(cfg, clients, case_id)
        signal.reference_faces(case)
        searches_before = clients["counter"].count("rekognition.SearchFacesByImage")
        for crop in (tiny, blurred):
            res = signal.face_signal(case, encode_jpeg(crop))
            assert not res.usable and res.similarity is None, res.reason
        assert clients["counter"].count("rekognition.SearchFacesByImage") == searches_before

    def test_a_crop_without_a_face_is_not_usable(self, cfg, clients, photos, make_case):
        case_id = make_case([photos["person_a"]])
        wall = np.full((300, 200, 3), 128, np.uint8)
        res = make_signal(cfg, clients).face_signal(open_case(cfg, clients, case_id), encode_jpeg(wall))
        assert not res.usable and res.similarity is None

    def test_case_without_photo_makes_no_rekognition_call(self, cfg, clients, photos, make_case):
        case_id = make_case([])
        before = clients["counter"].count("rekognition")
        res = make_signal(cfg, clients).face_signal(open_case(cfg, clients, case_id), photos["person_a"])
        assert res == NO_FACE_SIGNAL
        assert clients["counter"].count("rekognition") == before

    def test_call_cap_makes_the_face_unusable_instead_of_failing(self, cfg, clients, photos, make_case):
        case_id = make_case([photos["person_a"]])
        case = open_case(cfg, clients, case_id)
        signal = make_signal(cfg, clients, limit=1)  # one call allowed: the reference check uses it up
        res = signal.face_signal(case, photos["person_a_other"])
        assert not res.usable and res.similarity is None

    def test_face_calls_are_counted_against_the_face_cap(self, cfg, clients, photos, make_case):
        case_id = make_case([photos["person_a"]])
        limiter = CallLimiter("rekognition-faces", 200)
        signal = FaceSignal(cfg, clients["rek"], clients["s3"], clients["ddb"].Table(cfg.cases_table), limiter, lambda s: None)
        case = open_case(cfg, clients, case_id)
        signal.reference_faces(case)
        used = limiter.used()
        signal.face_signal(case, photos["person_a_other"], ("s1", 1))
        signal.face_signal(case, photos["person_a_other"], ("s1", 1))  # same Candidate and frame: cached DetectFaces
        assert limiter.used() - used == 1 + 2  # one DetectFaces, two SearchFacesByImage

    def test_delete_case_face_collection_removes_it(self, cfg, clients, photos, make_case):
        case_id = make_case([photos["person_a"]])
        ref = make_signal(cfg, clients).reference_faces(open_case(cfg, clients, case_id))
        assert ref is not None
        assert len(clients["rek"].list_faces(CollectionId=ref.collection_id)["Faces"]) == 1
        assert delete_case_face_collection(case_id, clients["rek"], cfg.collection_prefix) is True
        with pytest.raises(ClientError) as gone:  # the dev policy allows neither ListCollections nor DescribeCollection
            clients["rek"].list_faces(CollectionId=ref.collection_id)
        assert gone.value.response["Error"]["Code"] == "ResourceNotFoundException"
        assert delete_case_face_collection(case_id, clients["rek"], cfg.collection_prefix) is False
