"""Ticket 08 against the real DynamoDB tables (safehaven-drones, safehaven-match-alerts). Items are removed afterwards."""

from __future__ import annotations

import math
import uuid
from datetime import datetime, timezone
from decimal import Decimal

import boto3
import pytest

from safehaven_worker.drone_track import DroneLocator, load_location_config
from safehaven_worker.location import estimate_ground_location, DroneSnapshot
from safehaven_worker.scorer import Attribute
from safehaven_worker.store import AlertDraft, Store

pytestmark = pytest.mark.usefixtures("aws_ready")


@pytest.fixture(scope="module")
def ddb(cfg):
    return boto3.Session(region_name=cfg.region).resource("dynamodb", region_name=cfg.region)


@pytest.fixture
def seeded(ddb, cfg):
    """A real Drone item with a track at 40 m, assigned to a throwaway Case."""
    loc_cfg = load_location_config()
    drones = ddb.Table(loc_cfg.drones_table)
    case_id = str(uuid.uuid4())
    drone_id = f"test-drone-{uuid.uuid4().hex[:8]}"
    now_ms = int(datetime.now(timezone.utc).timestamp() * 1000)
    track = [{"t": now_ms - 4000 + i * 1000, "lat": Decimal("26.9120") + Decimal(i) * Decimal("0.00001"),
              "lng": Decimal("75.7880"), "altitudeMeters": Decimal(40), "headingDegrees": Decimal(0)} for i in range(5)]
    drones.put_item(Item={"droneId": drone_id, "assignedCaseId": case_id, "state": "dispatched", "track": track,
                          "expiresAt": int(now_ms / 1000) + 600})
    alerts = ddb.Table(cfg.match_alerts_table)
    created: list[str] = []
    yield loc_cfg, case_id, drone_id, now_ms, track, created
    drones.delete_item(Key={"droneId": drone_id})
    for alert_id in created:
        alerts.delete_item(Key={"caseId": case_id, "alertId": alert_id})


def captured(ms: int) -> str:
    return datetime.fromtimestamp(ms / 1000, tz=timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def test_locator_reads_real_track_and_estimates(ddb, seeded):
    loc_cfg, case_id, drone_id, now_ms, track, _ = seeded
    box = (0.9, 0.0, 0.05, 0.05)
    loc, reason = DroneLocator(ddb, loc_cfg).locate(case_id, captured(now_ms - 2000), box, (1280, 720))
    assert reason is None and loc is not None and loc["droneId"] == drone_id
    # Independent expectation: interpolated at the middle sample (index 2), 40 m, heading 0
    lat0 = 26.9120 + 2 * 0.00001
    cx, cy = 0.925, 0.025
    east = 40 * (2 * cx - 1) * math.tan(math.radians(41))
    north = 40 * (1 - 2 * cy) * math.tan(math.radians(26))
    assert loc["lat"] == pytest.approx(lat0 + math.degrees(north / 6_371_008.8), abs=1e-7)
    assert loc["lng"] == pytest.approx(75.7880 + math.degrees(east / (6_371_008.8 * math.cos(math.radians(lat0)))), abs=1e-7)
    assert loc["droneAltitudeMeters"] == 40 and loc["errorRadiusMeters"] > 3


def test_locator_reports_reason_when_track_does_not_cover_the_frame(ddb, seeded):
    loc_cfg, case_id, _, now_ms, _, _ = seeded
    loc, reason = DroneLocator(ddb, loc_cfg).locate(case_id, captured(now_ms - 3_600_000), (0.4, 0.4, 0.1, 0.1))
    assert loc is None and "no position sample that old" in reason


def test_put_alert_stores_location_or_null_with_reason(ddb, cfg, seeded):
    loc_cfg, case_id, drone_id, now_ms, _, created = seeded
    alerts = ddb.Table(cfg.match_alerts_table)
    store = Store(ddb, cfg.sightings_table, cfg.match_alerts_table, DroneLocator(ddb, loc_cfg))

    def draft(ms: int) -> AlertDraft:
        return AlertDraft(case_id=case_id, sighting_id="abc123", match_score=80, description_score=80,
                          face_similarity=None, face_used=False, reasoning="test",
                          attributes=(Attribute("jacket", "navy", "dark blue", True),), frame_key="k", annotated_frame_key="a",
                          video_timestamp_seconds=1.0, captured_at=captured(ms), box=(0.45, 0.45, 0.1, 0.1),
                          expires_at=int(now_ms / 1000) + 600, frame_size=(1280, 720))

    ok = store.put_alert(draft(now_ms - 2000))
    old = store.put_alert(draft(now_ms - 3_600_000))
    created += [ok, old]
    item = alerts.get_item(Key={"caseId": case_id, "alertId": ok}, ConsistentRead=True)["Item"]
    loc = item["location"]
    assert set(loc) == {"lat", "lng", "errorRadiusMeters", "droneId", "droneAltitudeMeters", "estimatedAt"}
    assert loc["droneId"] == drone_id and abs(float(loc["lat"]) - 26.91202) < 1e-4 and "locationReason" not in item
    item = alerts.get_item(Key={"caseId": case_id, "alertId": old}, ConsistentRead=True)["Item"]
    assert item["location"] is None and "no position sample that old" in item["locationReason"]


def test_altitude_changes_the_stored_result(ddb, seeded):
    loc_cfg, case_id, _, now_ms, track, _ = seeded
    box = (0.7, 0.1, 0.05, 0.05)
    snap = lambda alt: DroneSnapshot("d", now_ms, 26.912, 75.788, alt, 0)  # noqa: E731
    a = estimate_ground_location(snap(30), loc_cfg.camera, loc_cfg.error, box).estimate
    b = estimate_ground_location(snap(60), loc_cfg.camera, loc_cfg.error, box).estimate
    assert a and b and (a.lat, a.lng) != (b.lat, b.lng)
