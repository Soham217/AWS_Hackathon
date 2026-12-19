"""Location estimator (ticket 08): projects a Candidate's bounding-box centre onto flat ground.

Pure functions, no AWS. Assumptions: flat ground at altitude 0, ideal pinhole camera (no lens distortion),
the Drone position, altitude and heading come from the simulated GPS. Pitch 90 means straight down; at
pitch p < 90 the optical axis points p degrees below the horizon, towards the Drone heading. The top of
the image is the forward direction.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

EARTH_RADIUS_M = 6_371_008.8  # same value as backend/src/utils/geo.ts


@dataclass(frozen=True)
class Camera:
    pitch_degrees: float
    horizontal_fov_degrees: float
    vertical_fov_degrees: float


@dataclass(frozen=True)
class LocationErrorConfig:
    position_error_meters: float
    heading_error_degrees: float
    altitude_error_meters: float


@dataclass(frozen=True)
class DroneSnapshot:
    """Same fields as backend DroneSnapshot (position flattened)."""
    drone_id: str
    timestamp_ms: float
    lat: float
    lng: float
    altitude_meters: float
    heading_degrees: float


@dataclass(frozen=True)
class GroundEstimate:
    lat: float
    lng: float
    error_radius_meters: float


@dataclass(frozen=True)
class EstimateResult:
    """Either an estimate or None with the reason it could not be made."""
    estimate: GroundEstimate | None
    reason: str | None = None


def _offset_meters(box_cx: float, box_cy: float, altitude: float, heading_deg: float, cam: Camera) -> tuple[float, float] | None:
    """(east, north) metres from the point under the Drone to where the pixel ray meets the ground, or None."""
    pitch = math.radians(cam.pitch_degrees)
    tx = (2 * box_cx - 1) * math.tan(math.radians(cam.horizontal_fov_degrees) / 2)
    ty = (1 - 2 * box_cy) * math.tan(math.radians(cam.vertical_fov_degrees) / 2)
    # Ray in (forward-horizontal, right, up) = axis + tx * right + ty * image-up.
    fwd = math.cos(pitch) + ty * math.sin(pitch)
    up = -math.sin(pitch) + ty * math.cos(pitch)
    if up >= -1e-9:
        return None  # at or above the horizon
    t = altitude / -up
    f, r = t * fwd, t * tx
    h = math.radians(heading_deg)
    return f * math.sin(h) + r * math.cos(h), f * math.cos(h) - r * math.sin(h)


def _to_latlng(lat: float, lng: float, east: float, north: float) -> tuple[float, float]:
    dlat = math.degrees(north / EARTH_RADIUS_M)
    dlng = math.degrees(east / (EARTH_RADIUS_M * math.cos(math.radians(lat))))
    return lat + dlat, lng + dlng


def estimate_ground_location(
    drone: DroneSnapshot,
    cam: Camera,
    err: LocationErrorConfig,
    box: tuple[float, float, float, float],
    frame_size: tuple[int, int] | None = None,
) -> EstimateResult:
    """Projects the centre of ``box`` (left, top, width, height, normalised 0-1) to the ground.

    ``frame_size`` is (width, height) in pixels; with it the error radius includes one pixel's ground footprint.
    The error radius (metres) is the root sum of squares of: one pixel's footprint, half the box's ground
    diagonal (the person is somewhere inside the box), the Drone position error, the effect of the heading
    error (rotating the offset) and of the altitude error (rescaling the offset).
    """
    left, top, width, height = box
    if not all(math.isfinite(v) for v in box) or width <= 0 or height <= 0:
        return EstimateResult(None, "invalid bounding box")
    if drone.altitude_meters <= 0:
        return EstimateResult(None, "Drone altitude is not above the ground")
    cx, cy = left + width / 2, top + height / 2
    cx, cy = min(max(cx, 0.0), 1.0), min(max(cy, 0.0), 1.0)
    alt, hdg = drone.altitude_meters, drone.heading_degrees

    centre = _offset_meters(cx, cy, alt, hdg, cam)
    if centre is None:
        return EstimateResult(None, "the ray through the box centre does not reach the ground (at or above the horizon)")

    def at(x: float, y: float, a: float = alt) -> tuple[float, float] | None:
        return _offset_meters(min(max(x, 0.0), 1.0), min(max(y, 0.0), 1.0), a, hdg, cam)

    # Ground extent of the box, from the midpoints of its four edges.
    l, r_, t_, b = at(left, cy), at(left + width, cy), at(cx, top), at(cx, top + height)
    if l is None or r_ is None or t_ is None or b is None:
        return EstimateResult(None, "the box reaches the horizon, so its ground extent is unbounded")
    gw, gh = math.dist(l, r_), math.dist(t_, b)
    box_term = math.hypot(gw, gh) / 2

    pixel_term = 0.0
    if frame_size is not None and frame_size[0] > 0 and frame_size[1] > 0:
        px, py = at(cx + 1 / frame_size[0], cy), at(cx, cy + 1 / frame_size[1])
        if px is not None and py is not None:
            pixel_term = max(math.dist(px, centre), math.dist(py, centre))

    ground_distance = math.hypot(*centre)
    heading_term = ground_distance * math.radians(abs(err.heading_error_degrees))
    lo = at(cx, cy, max(alt - err.altitude_error_meters, 1e-6))
    hi = at(cx, cy, alt + err.altitude_error_meters)
    altitude_term = max(math.dist(lo, centre), math.dist(hi, centre)) if lo and hi else 0.0

    radius = math.sqrt(pixel_term**2 + box_term**2 + err.position_error_meters**2 + heading_term**2 + altitude_term**2)
    lat, lng = _to_latlng(drone.lat, drone.lng, centre[0], centre[1])
    return EstimateResult(GroundEstimate(lat, lng, radius))
