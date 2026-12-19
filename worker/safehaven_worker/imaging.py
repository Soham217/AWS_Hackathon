"""Frame encoding, person crops and annotated frames (OpenCV)."""

from __future__ import annotations

import cv2
import numpy as np

from .tracker import Box


def encode_jpeg(image: np.ndarray, quality: int = 90) -> bytes:
    ok, buf = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, quality])
    if not ok:
        raise ValueError("JPEG encoding failed")
    return buf.tobytes()


def pixel_rect(box: Box, width: int, height: int, padding_fraction: float = 0.0) -> tuple[int, int, int, int]:
    """Normalised box to clamped pixel ``(x1, y1, x2, y2)``, padded by a fraction of the box size per side."""
    left, top, w, h = box
    x1 = (left - w * padding_fraction) * width
    y1 = (top - h * padding_fraction) * height
    x2 = (left + w + w * padding_fraction) * width
    y2 = (top + h + h * padding_fraction) * height
    return (
        max(0, int(np.floor(x1))),
        max(0, int(np.floor(y1))),
        min(width, int(np.ceil(x2))),
        min(height, int(np.ceil(y2))),
    )


def crop_person(frame: np.ndarray, box: Box, padding_fraction: float) -> np.ndarray | None:
    """Crop of the box with padding, or None if it has no area."""
    h, w = frame.shape[:2]
    x1, y1, x2, y2 = pixel_rect(box, w, h, padding_fraction)
    if x2 <= x1 or y2 <= y1:
        return None
    return frame[y1:y2, x1:x2].copy()


def crop_long_enough(frame: np.ndarray, box: Box, min_pixels: int) -> bool:
    """True when the unpadded box is at least ``min_pixels`` on its shorter side."""
    h, w = frame.shape[:2]
    return min(box[2] * w, box[3] * h) >= min_pixels


def annotate_frame(frame: np.ndarray, box: Box, label: str) -> np.ndarray:
    """Copy of the frame with the Candidate's bounding box and a label drawn on it."""
    out = frame.copy()
    h, w = out.shape[:2]
    x1, y1, x2, y2 = pixel_rect(box, w, h)
    thickness = max(2, round(min(w, h) / 300))
    cv2.rectangle(out, (x1, y1), (x2, y2), (0, 0, 255), thickness)
    scale = max(0.5, min(w, h) / 900)
    (tw, th), base = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, scale, thickness)
    ty = y1 - 6 if y1 - th - base - 6 >= 0 else y2 + th + 6
    ty = min(ty, h - base - 1)
    cv2.rectangle(out, (x1, ty - th - base), (min(w - 1, x1 + tw + 4), ty + base), (0, 0, 255), -1)
    cv2.putText(out, label, (x1 + 2, ty), cv2.FONT_HERSHEY_SIMPLEX, scale, (255, 255, 255), thickness, cv2.LINE_AA)
    return out


def annotate_label(image: np.ndarray, label: str) -> np.ndarray:
    """Copy of a crop with a label bar at the top.

    Used by the split pipeline: the cloud side receives only the person crop, not the full frame, so it
    cannot draw the Candidate's box in frame coordinates.
    """
    out = image.copy()
    h, w = out.shape[:2]
    thickness = max(1, round(min(w, h) / 150))
    scale = max(0.4, min(w, h) / 300)
    (tw, th), base = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, scale, thickness)
    bar = min(h - 1, th + base + 2)
    cv2.rectangle(out, (0, 0), (min(w - 1, tw + 4), bar), (0, 0, 255), -1)
    cv2.putText(out, label, (2, min(bar - 2, h - 1)), cv2.FONT_HERSHEY_SIMPLEX, scale, (255, 255, 255),
                thickness, cv2.LINE_AA)
    return out
