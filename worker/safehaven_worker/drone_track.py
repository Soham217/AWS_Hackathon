"""Drone position at a frame's moment (ticket 08).

``interpolate_snapshot`` is a line-for-line port of ``interpolateSnapshot`` in
backend/src/services/fleetSimulator.ts (same semantics, same errors). ``DroneLocator`` reads the ``track``
stored by the backend in safehaven-drones and writes the estimate for a Match Alert. It never invents a position.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any

from .config import ConfigError, _num, _read, _str, config_dir
from .location import Camera, DroneSnapshot, EstimateResult, LocationErrorConfig, estimate_ground_location

FUTURE_TOLERANCE_MS = 2000  # same as the backend


class TrackError(Exception):
    """The track does not cover the requested time."""


def interpolate_snapshot(drone_id: str, track: list[dict[str, Any]], timestamp_ms: float) -> DroneSnapshot:
    """Position interpolated between the two samples around ``timestamp_ms`` (samples oldest first, ``t`` in epoch ms).
    Heading is taken from the earlier sample."""
    if not track:
        raise TrackError(f"No position samples for Drone {drone_id}")
    first, last = track[0], track[-1]
    if timestamp_ms < first["t"]:
        raise TrackError(f"Drone {drone_id} has no position sample that old ({timestamp_ms} < {first['t']})")
    if timestamp_ms > last["t"] + FUTURE_TOLERANCE_MS:
        raise TrackError(f"Drone {drone_id} has no position sample that new ({timestamp_ms} > {last['t']})")
    if timestamp_ms >= last["t"]:
        return _snapshot(drone_id, timestamp_ms, last, last, 0.0)
    i = len(track) - 2
    while i > 0 and track[i]["t"] > timestamp_ms:
        i -= 1
    a, b = track[i], track[i + 1]
    f = 0.0 if b["t"] == a["t"] else (timestamp_ms - a["t"]) / (b["t"] - a["t"])
    return _snapshot(drone_id, timestamp_ms, a, b, f)


def _snapshot(drone_id: str, ts: float, a: dict[str, Any], b: dict[str, Any], f: float) -> DroneSnapshot:
    def lerp(key: str) -> float:
        x, y = float(a[key]), float(b[key])
        return x + (y - x) * f

    return DroneSnapshot(drone_id, ts, lerp("lat"), lerp("lng"), lerp("altitudeMeters"), float(a["headingDegrees"]))


@dataclass(frozen=True)
class LocationConfig:
    camera: Camera
    error: LocationErrorConfig
    drones_table: str


def load_location_config(directory: Path | None = None) -> LocationConfig:
    directory = directory or config_dir()
    sim = _read(directory / "simulation.json")
    f = "config/simulation.json"
    cam = Camera(
        pitch_degrees=_num(sim, "camera.pitchDegrees", f, 0, 90, positive=True),
        horizontal_fov_degrees=_num(sim, "camera.horizontalFovDegrees", f, positive=True),
        vertical_fov_degrees=_num(sim, "camera.verticalFovDegrees", f, positive=True),
    )
    if cam.horizontal_fov_degrees >= 180 or cam.vertical_fov_degrees >= 180:
        raise ConfigError(f"Invalid {f}: field of view must be below 180 degrees")
    err = LocationErrorConfig(
        position_error_meters=_num(sim, "locationError.positionErrorMeters", f, 0),
        heading_error_degrees=_num(sim, "locationError.headingErrorDegrees", f, 0, 90),
        altitude_error_meters=_num(sim, "locationError.altitudeErrorMeters", f, 0),
    )
    drones_table = _str(_read(directory / "aws.json"), "tables.drones", "config/aws.json")
    return LocationConfig(cam, err, drones_table)


def iso_to_ms(stamp: str) -> int:
    return int(round(datetime.fromisoformat(stamp.replace("Z", "+00:00")).timestamp() * 1000))


class DroneLocator:
    """Finds the Drone for a Case, reads its track and estimates the ground location of a box."""

    def __init__(self, dynamodb_resource: Any, cfg: LocationConfig) -> None:
        self._table = dynamodb_resource.Table(cfg.drones_table)
        self._cfg = cfg

    def _drones(self) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        kwargs: dict[str, Any] = {}
        while True:
            res = self._table.scan(**kwargs)
            items.extend(res.get("Items", []))
            if "LastEvaluatedKey" not in res:
                return items
            kwargs["ExclusiveStartKey"] = res["LastEvaluatedKey"]

    @staticmethod
    def _track(item: dict[str, Any]) -> list[dict[str, Any]]:
        return [{k: float(v) for k, v in s.items()} for s in item.get("track", [])]

    def locate(self, case_id: str, captured_at: str, box: tuple[float, float, float, float],
               frame_size: tuple[int, int] | None = None) -> tuple[dict[str, Any] | None, str | None]:
        """Returns (location dict, None) or (None, reason). Candidate Drones: the one assigned to the Case first,
        then any other whose track covers the frame's moment (lowest id first)."""
        try:
            ts = iso_to_ms(captured_at)
            drones = sorted(self._drones(), key=lambda d: (d.get("assignedCaseId") != case_id, str(d["droneId"])))
        except Exception as err:  # DynamoDB or timestamp problem: say so, never guess
            return None, f"Drone position unavailable: {type(err).__name__}"
        if not drones:
            return None, "no Drone in the fleet"
        reasons: list[str] = []
        for item in drones:
            drone_id = str(item["droneId"])
            try:
                snap = interpolate_snapshot(drone_id, self._track(item), ts)
            except TrackError as err:
                reasons.append(str(err))
                continue
            result = estimate_ground_location(snap, self._cfg.camera, self._cfg.error, box, frame_size)
            if result.estimate is None:
                return None, result.reason
            return _location_item(snap, result), None
        return None, reasons[0]


def _location_item(snap: DroneSnapshot, result: EstimateResult) -> dict[str, Any]:
    est = result.estimate
    assert est is not None
    return {
        "lat": est.lat,
        "lng": est.lng,
        "errorRadiusMeters": est.error_radius_meters,
        "droneId": snap.drone_id,
        "droneAltitudeMeters": snap.altitude_meters,
        "estimatedAt": datetime.now().astimezone().isoformat(timespec="milliseconds"),
    }
