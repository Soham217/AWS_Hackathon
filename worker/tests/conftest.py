from __future__ import annotations

import os
from pathlib import Path

import cv2
import numpy as np
import pytest

from safehaven_worker.config import load_config

WORKER_DIR = Path(__file__).resolve().parents[1]
TMP_DIR = WORKER_DIR / "tmp"  # gitignored


def write_test_video(path: Path, fps: int = 10, seconds: int = 3, size: tuple[int, int] = (320, 240)) -> int:
    """Writes a real video file with OpenCV. Frame i is a uniform grey of level 10 + 8*i, so a decoded
    frame tells which index was read. Returns the frame count. This is test input, not a stand-in for AWS."""
    path.parent.mkdir(parents=True, exist_ok=True)
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"MJPG"), fps, size)
    assert writer.isOpened(), "OpenCV could not open a VideoWriter for MJPG/AVI"
    count = fps * seconds
    for i in range(count):
        writer.write(np.full((size[1], size[0], 3), 10 + 8 * i, dtype=np.uint8))
    writer.release()
    return count


def frame_level_to_index(frame: np.ndarray) -> int:
    return round((float(frame.mean()) - 10) / 8)


@pytest.fixture(scope="session")
def video_path() -> Path:
    path = TMP_DIR / "sampler-test.avi"
    write_test_video(path)
    return path


@pytest.fixture(scope="session")
def cfg():
    return load_config()


@pytest.fixture(scope="session")
def aws_ready():
    if not os.environ.get("AWS_PROFILE") and not os.environ.get("AWS_ACCESS_KEY_ID"):
        pytest.skip("AWS credentials not configured: set AWS_PROFILE=safehaven to run the AWS tests")
