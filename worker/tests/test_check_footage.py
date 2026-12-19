"""Tests for scripts/check_footage.py: the pure parts, and the file-problem exit paths (no AWS needed)."""

from __future__ import annotations

import sys
from collections import Counter
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).resolve().parents[2] / "scripts"
sys.path.insert(0, str(SCRIPTS))

import check_footage as cf  # noqa: E402
from safehaven_worker.config import load_config  # noqa: E402


def summary(**over):
    base = {
        "frames": 10, "frames_decoded": 10, "frames_with_person": 10, "frames_with_usable_face": 6,
        "people_checked": 20, "people_with_usable_face": 10, "median_person_min_side_px": 160.0,
        "median_face_px": 60.0, "reasons": Counter({"ok": 10, "face too small": 2}),
    }
    base.update(over)
    return base


VIDEO = {"duration_seconds": 150.0, "width": 1920, "height": 1080}


def test_sample_positions_are_inside_the_clip_and_even():
    pos = cf.sample_positions(100.0, 4)
    assert pos == [12.5, 37.5, 62.5, 87.5]
    assert cf.sample_positions(10.0, 0) == [5.0]


def test_good_footage_gets_no_warnings():
    assert cf.advise(summary(), load_config(), VIDEO) == []


def test_small_faces_advice_names_the_fix():
    tips = cf.advise(summary(median_person_min_side_px=50.0, reasons=Counter({"face too small": 15, "ok": 5}),
                             frames_with_usable_face=1), load_config(), VIDEO)
    text = " ".join(tips)
    assert "Faces too small: lower the camera or crop/zoom" in text


def test_no_people_is_reported_and_stops_further_advice():
    tips = cf.advise(summary(frames_with_person=0), load_config(), VIDEO)
    assert len(tips) == 1 and "No Person was detected" in tips[0]


def test_short_and_low_resolution_clips_are_flagged():
    tips = cf.advise(summary(), load_config(), {"duration_seconds": 40.0, "width": 640, "height": 360})
    text = " ".join(tips)
    assert "40 s" in text and "640x360" in text


def test_missing_file_exits_1(capsys):
    assert cf.main(["definitely-not-here.mp4"]) == 1
    assert "File not found" in capsys.readouterr().out


def test_unreadable_file_exits_1_with_opencv_message(tmp_path, capsys):
    bad = tmp_path / "bad.mp4"
    bad.write_bytes(b"this is not a video")
    assert cf.main([str(bad)]) == 1
    assert "cannot open video file" in capsys.readouterr().out


def test_frames_option_is_validated(capsys):
    assert cf.main(["x.mp4", "--frames", "0"]) == 1
    assert "--frames" in capsys.readouterr().out


@pytest.mark.parametrize("n", [1, 12, 60])
def test_sample_count_matches_request(n):
    assert len(cf.sample_positions(90.0, n)) == n
