"""Ticket 08: location estimator (pure geometry) and Drone snapshot interpolation. Expected values are computed
analytically from the pinhole model, not by calling the code under test."""

from __future__ import annotations

import json
import math
import shutil
import subprocess
from dataclasses import replace
from pathlib import Path

import pytest

from safehaven_worker.drone_track import TrackError, interpolate_snapshot, load_location_config
from safehaven_worker.location import EARTH_RADIUS_M, Camera, DroneSnapshot, LocationErrorConfig, estimate_ground_location

CAM = Camera(pitch_degrees=90, horizontal_fov_degrees=82, vertical_fov_degrees=52)
ERR = LocationErrorConfig(position_error_meters=3, heading_error_degrees=5, altitude_error_meters=2)
NO_ERR = LocationErrorConfig(0, 0, 0)
LAT, LNG = 26.9, 75.7
M_PER_DEG_LAT = math.radians(1) * EARTH_RADIUS_M


def drone(alt: float = 40, heading: float = 0) -> DroneSnapshot:
    return DroneSnapshot("d", 0, LAT, LNG, alt, heading)


def centred_box(cx: float, cy: float, size: float = 0.02) -> tuple[float, float, float, float]:
    return (cx - size / 2, cy - size / 2, size, size)


def offset_m(est) -> tuple[float, float]:
    """(east, north) metres from the Drone, by an independent flat-earth conversion."""
    return ((est.lng - LNG) * M_PER_DEG_LAT * math.cos(math.radians(LAT)), (est.lat - LAT) * M_PER_DEG_LAT)


def estimate(box, alt=40, heading=0, cam=CAM, err=NO_ERR, frame_size=None):
    res = estimate_ground_location(drone(alt, heading), cam, err, box, frame_size)
    assert res.estimate is not None, res.reason
    return res.estimate


def test_straight_down_centre_is_under_the_drone():
    e = estimate(centred_box(0.5, 0.5))
    assert offset_m(e) == pytest.approx((0, 0), abs=1e-6)


def test_straight_down_edges_match_analytic_offsets():
    # right edge of the frame: east = alt * tan(hfov / 2); top edge: north = alt * tan(vfov / 2)
    east, north = offset_m(estimate(centred_box(1.0, 0.5), alt=40))
    assert east == pytest.approx(40 * math.tan(math.radians(41)), rel=1e-6)
    assert north == pytest.approx(0, abs=1e-6)
    east, north = offset_m(estimate(centred_box(0.5, 0.0), alt=40))
    assert east == pytest.approx(0, abs=1e-6)
    assert north == pytest.approx(40 * math.tan(math.radians(26)), rel=1e-6)
    # a quarter of the way from the centre to the left edge, bottom half: west and south
    east, north = offset_m(estimate(centred_box(0.25, 0.75), alt=40))
    assert east == pytest.approx(-0.5 * 40 * math.tan(math.radians(41)), rel=1e-6)
    assert north == pytest.approx(-0.5 * 40 * math.tan(math.radians(26)), rel=1e-6)


def test_heading_rotates_the_offset_clockwise():
    # Top of the image is forward. Heading 90 (east) puts a top-edge box east of the Drone.
    east, north = offset_m(estimate(centred_box(0.5, 0.0), heading=90))
    d = 40 * math.tan(math.radians(26))
    assert east == pytest.approx(d, rel=1e-6)
    assert north == pytest.approx(0, abs=1e-6)
    # Heading 90: the image's right side is south.
    east, north = offset_m(estimate(centred_box(1.0, 0.5), heading=90))
    assert east == pytest.approx(0, abs=1e-6)
    assert north == pytest.approx(-40 * math.tan(math.radians(41)), rel=1e-6)
    # Heading 180: forward is south.
    _, north = offset_m(estimate(centred_box(0.5, 0.0), heading=180))
    assert north == pytest.approx(-d, rel=1e-6)


def test_oblique_pitch_shifts_forward():
    # Pitch 45, box at the image centre: the ray is 45 degrees below the horizon, so ground distance = altitude.
    cam = replace(CAM, pitch_degrees=45)
    east, north = offset_m(estimate(centred_box(0.5, 0.5), cam=cam, alt=40))
    assert (east, north) == pytest.approx((0, 40), rel=1e-6, abs=1e-6)
    # Pitch 60 -> alt / tan(60)
    cam = replace(CAM, pitch_degrees=60)
    _, north = offset_m(estimate(centred_box(0.5, 0.5), cam=cam, alt=40))
    assert north == pytest.approx(40 / math.tan(math.radians(60)), rel=1e-6)
    assert north < 40 * math.tan(math.radians(26)) + 40  # forward of the Drone, and less than pitch 45
    # Straight down for comparison: no forward shift
    assert offset_m(estimate(centred_box(0.5, 0.5)))[1] == pytest.approx(0, abs=1e-6)


def test_different_altitude_gives_different_result():
    a = estimate(centred_box(0.8, 0.2), alt=30)
    b = estimate(centred_box(0.8, 0.2), alt=60)
    assert (a.lat, a.lng) != (b.lat, b.lng)
    (ea, na), (eb, nb) = offset_m(a), offset_m(b)
    assert eb == pytest.approx(2 * ea, rel=1e-6) and nb == pytest.approx(2 * na, rel=1e-6)


def test_ray_above_horizon_returns_none_with_reason():
    cam = replace(CAM, pitch_degrees=20)  # top edge looks 26 degrees above the axis, so 6 degrees above the horizon
    res = estimate_ground_location(drone(), cam, ERR, centred_box(0.5, 0.0), None)
    assert res.estimate is None and "horizon" in (res.reason or "")


def test_invalid_inputs_return_none():
    assert estimate_ground_location(drone(alt=0), CAM, ERR, centred_box(0.5, 0.5)).estimate is None
    assert estimate_ground_location(drone(), CAM, ERR, (0.1, 0.1, 0.0, 0.2)).estimate is None


def test_error_radius_grows_with_altitude_and_includes_config_terms():
    box = centred_box(0.7, 0.3, 0.1)
    low = estimate(box, alt=20, err=ERR, frame_size=(1280, 720)).error_radius_meters
    high = estimate(box, alt=80, err=ERR, frame_size=(1280, 720)).error_radius_meters
    assert high > low > ERR.position_error_meters
    # With every term off except the position error, the radius is exactly that error (tiny box, no frame size).
    only_pos = LocationErrorConfig(3, 0, 0)
    tiny = estimate(centred_box(0.5, 0.5, 1e-9), err=only_pos).error_radius_meters
    assert tiny == pytest.approx(3, abs=1e-3)


def test_pixel_footprint_matches_analytic_value_at_the_centre():
    # Straight down at the centre one pixel spans alt * tan(hfov/2) * 2 / W in x.
    e = estimate(centred_box(0.5, 0.5, 1e-9), alt=40, err=NO_ERR, frame_size=(1000, 1000))
    dx = 40 * 2 * math.tan(math.radians(41)) / 1000
    dy = 40 * 2 * math.tan(math.radians(26)) / 1000
    assert e.error_radius_meters == pytest.approx(max(dx, dy), rel=1e-3)


def test_config_is_read_from_simulation_json():
    cfg = load_location_config()
    assert (cfg.camera.pitch_degrees, cfg.camera.horizontal_fov_degrees, cfg.camera.vertical_fov_degrees) == (90, 82, 52)
    assert cfg.error.position_error_meters > 0 and cfg.drones_table == "safehaven-drones"


# --- Drone snapshot interpolation: same fixtures as the TypeScript implementation -------------------------------

TRACK = [
    {"t": 1000, "lat": 26.9, "lng": 75.7, "altitudeMeters": 40, "headingDegrees": 10},
    {"t": 3000, "lat": 26.9002, "lng": 75.7004, "altitudeMeters": 50, "headingDegrees": 20},
    {"t": 5000, "lat": 26.9004, "lng": 75.7008, "altitudeMeters": 45, "headingDegrees": 30},
]
# Produced by running interpolateSnapshot('d', track, ts) from backend/src/services/fleetSimulator.ts.
TS_EXPECTED = {
    1000: (26.9, 75.7, 40, 10),
    2000: (26.900100000000002, 75.7002, 45, 10),
    3500: (26.90025, 75.7005, 48.75, 20),
    5000: (26.9004, 75.7008, 45, 30),
    6500: (26.9004, 75.7008, 45, 30),
}


@pytest.mark.parametrize("ts", sorted(TS_EXPECTED))
def test_interpolation_matches_typescript_fixtures(ts):
    s = interpolate_snapshot("d", TRACK, ts)
    assert (s.lat, s.lng, s.altitude_meters, s.heading_degrees) == pytest.approx(TS_EXPECTED[ts], abs=1e-12)


@pytest.mark.parametrize("ts,fragment", [(999, "no position sample that old"), (7001, "no position sample that new")])
def test_interpolation_errors_like_typescript(ts, fragment):
    with pytest.raises(TrackError, match=fragment):
        interpolate_snapshot("d", TRACK, ts)
    with pytest.raises(TrackError, match="No position samples"):
        interpolate_snapshot("d", [], 1)


def test_interpolation_agrees_with_the_built_typescript_code():
    dist = Path(__file__).resolve().parents[2] / "backend" / "dist" / "services" / "fleetSimulator.js"
    if not dist.is_file() or shutil.which("node") is None:
        pytest.skip("backend/dist not built or node not installed: run `npm run build` in backend")
    script = ("const f=require(process.argv[1]);const tr=JSON.parse(process.argv[2]);"
              "console.log(JSON.stringify(process.argv.slice(3).map(t=>f.interpolateSnapshot('d',tr,Number(t)))))")
    stamps = [1000, 1234, 2000, 2999, 3000, 3500, 4999, 5000, 6900]
    out = subprocess.run(["node", "-e", script, str(dist), json.dumps(TRACK), *map(str, stamps)],
                         capture_output=True, text=True, check=True).stdout
    for ts, ts_snap in zip(stamps, json.loads(out)):
        py = interpolate_snapshot("d", TRACK, ts)
        assert (py.lat, py.lng, py.altitude_meters, py.heading_degrees) == pytest.approx(
            (ts_snap["position"]["lat"], ts_snap["position"]["lng"], ts_snap["altitudeMeters"], ts_snap["headingDegrees"]),
            abs=1e-12)
