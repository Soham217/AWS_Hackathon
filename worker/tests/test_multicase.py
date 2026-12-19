"""Ticket 11: several open Cases at once. Real Rekognition, S3 and DynamoDB; footage is a public-domain photo.

Cost caps are global (one limiter per service for the whole worker), so with N open Cases the per-minute caps
still hold. Tests that need a Bedrock answer are written in full and skip with the exact account error.
"""

from __future__ import annotations

import dataclasses
import threading
import time
import uuid

import boto3
import cv2
import numpy as np
import pytest

from safehaven_worker.cases import OpenCasePoller
from safehaven_worker.counting import CallCounter
from safehaven_worker.face import delete_case_face_collection
from tests.test_aws import (  # noqa: F401 - fixtures are imported by name so pytest registers them here
    NOBODY_PORTFOLIO, SCOUT_PORTFOLIO, bedrock_available, bedrock_client, ddb, make_worker, photo, s3, s3_keys,
    seeded_cases, session,
)
from tests.test_face import (  # noqa: F401
    case_item, clients, make_case, make_signal, open_case, photos,
)

pytestmark = pytest.mark.usefixtures("aws_ready")


def photo_video(path, photo_bytes: bytes, frames: int) -> None:
    img = cv2.imdecode(np.frombuffer(photo_bytes, "uint8"), cv2.IMREAD_COLOR)
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"MJPG"), 1, (img.shape[1], img.shape[0]))
    for _ in range(frames):
        writer.write(img)
    writer.release()


def analyse(worker, clock, frames: int) -> None:
    for _ in range(frames):
        while worker.step() != "analyzed":
            pass


def with_limits(cfg, **changes):
    return dataclasses.replace(cfg, limits=dataclasses.replace(cfg.limits, **changes))


def query_all(ddb, table: str, case_id: str) -> list[dict]:
    return ddb.Table(table).query(KeyConditionExpression=boto3.dynamodb.conditions.Key("caseId").eq(case_id),
                                  ConsistentRead=True)["Items"]


def test_two_open_cases_share_one_detection_call_per_frame_and_keep_separate_s3_prefixes(
        cfg, s3, photo, seeded_cases, tmp_path):
    video = tmp_path / "photo.avi"
    photo_video(video, photo, 4)
    a, b = seeded_cases(), seeded_cases(NOBODY_PORTFOLIO)
    counter = CallCounter()
    worker, source, clock = make_worker(with_limits(cfg, max_bedrock_calls_per_minute=4), video, {a, b}, counter)
    try:
        analyse(worker, clock, 2)
    finally:
        source.close()
    # DetectLabels is per frame, not per frame and Case.
    assert counter.count("rekognition.DetectLabels") == 2
    keys_a, keys_b = s3_keys(s3, cfg, a), s3_keys(s3, cfg, b)
    for case_id, keys in ((a, keys_a), (b, keys_b)):
        assert all(k.startswith(f"cases/{case_id}/") for k in keys)
        assert sum("/frames/" in k for k in keys) == 2
        assert sum("/crops/" in k for k in keys) >= 1
    assert not set(keys_a) & set(keys_b)


def test_bedrock_cap_is_global_across_open_cases(cfg, photo, seeded_cases, tmp_path):
    video = tmp_path / "photo.avi"
    photo_video(video, photo, 4)
    cap = 3
    cases = {seeded_cases(), seeded_cases(NOBODY_PORTFOLIO), seeded_cases()}
    counter = CallCounter()
    worker, source, clock = make_worker(with_limits(cfg, max_bedrock_calls_per_minute=cap), video, cases, counter)
    try:
        analyse(worker, clock, 2)  # the photo has 5+ people, so 3 Cases ask for many more than the cap
    finally:
        source.close()
    assert counter.count("bedrock-runtime") == cap  # not cap per Case: cap in total


def test_rekognition_cap_is_global_and_a_capped_frame_is_skipped_for_every_case(cfg, photo, seeded_cases, tmp_path):
    video = tmp_path / "photo.avi"
    photo_video(video, photo, 5)
    cases = {seeded_cases(), seeded_cases()}
    counter = CallCounter()
    worker, source, clock = make_worker(with_limits(cfg, max_rekognition_calls_per_minute=2,
                                                    max_bedrock_calls_per_minute=1), video, cases, counter)
    try:
        analyse(worker, clock, 4)
    finally:
        source.close()
    assert counter.count("rekognition.DetectLabels") == 2


def test_each_case_has_its_own_face_collection_and_scores_only_against_its_own_reference(
        cfg, clients, photos, make_case):
    a = make_case([photos["person_a"]])
    b = make_case([photos["person_b"]])
    signal = make_signal(cfg, clients)
    ref_a = signal.reference_faces(open_case(cfg, clients, a))
    ref_b = signal.reference_faces(open_case(cfg, clients, b))
    assert ref_a.collection_id == f"{cfg.collection_prefix}{a}" and ref_b.collection_id == f"{cfg.collection_prefix}{b}"
    assert ref_a.collection_id != ref_b.collection_id

    # Another photo of person A: high against Case A, clearly lower against Case B (a different person).
    own = signal.face_signal(open_case(cfg, clients, a), photos["person_a_other"])
    other = signal.face_signal(open_case(cfg, clients, b), photos["person_a_other"])
    assert own.usable and other.usable
    assert own.similarity >= 90 and other.similarity <= 50

    # Ending Case A removes its collection only.
    assert delete_case_face_collection(a, clients["rek"], cfg.collection_prefix) is True
    assert len(clients["rek"].list_faces(CollectionId=ref_b.collection_id)["Faces"]) == 1
    assert case_item(cfg, clients, b)["faceCollectionId"] == ref_b.collection_id


def test_dismissed_sightings_are_read_per_case(cfg, ddb, seeded_cases):
    a = seeded_cases(extra={"dismissedSightings": ["s-a"]})
    b = seeded_cases(extra={"dismissedSightings": ["s-b1", "s-b2"]})
    c = seeded_cases()
    found = {x.case_id: x for x in OpenCasePoller(ddb, cfg.cases_table, 3).fetch()}
    assert found[a].dismissed_sightings == {"s-a"}
    assert found[b].dismissed_sightings == {"s-b1", "s-b2"}
    assert found[c].dismissed_sightings == set()


def test_each_case_is_scored_against_its_own_portfolio_with_separate_rows(
        cfg, s3, ddb, photo, seeded_cases, tmp_path, bedrock_available):
    """Needs Bedrock (blocked at account level today: skips with the exact error)."""
    video = tmp_path / "photo.avi"
    photo_video(video, photo, 8)
    match, no_match = seeded_cases(SCOUT_PORTFOLIO), seeded_cases(NOBODY_PORTFOLIO)
    worker, source, clock = make_worker(cfg, video, {match, no_match}, CallCounter())
    try:
        analyse(worker, clock, 6)
    finally:
        source.close()
    alerts_match = query_all(ddb, cfg.match_alerts_table, match)
    assert alerts_match, "the matching description must raise a Match Alert for its own Case"
    assert not query_all(ddb, cfg.match_alerts_table, no_match)
    for case_id in (match, no_match):
        for row in query_all(ddb, cfg.sightings_table, case_id):
            assert row["caseId"] == case_id
            assert all(f["frameKey"].startswith(f"cases/{case_id}/") for f in row["frames"])
    assert all(a["annotatedFrameKey"].startswith(f"cases/{match}/") for a in alerts_match)