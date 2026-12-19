import pytest

from safehaven_worker.video import FrameSampler, VideoError, VideoSource
from tests.conftest import frame_level_to_index


def drive(sampler: FrameSampler, step: float, until: float):
    """Advances a manual loop clock in ``step`` increments and collects every sample taken."""
    out, t = [], 0.0
    while t <= until + 1e-9:
        s = sampler.sample(t)
        if s:
            out.append(s)
        t = round(t + step, 6)
    return out


def test_source_reads_native_timeline(video_path):
    src = VideoSource(video_path)
    try:
        assert src.fps == 10 and src.frame_count == 30 and src.duration == 3.0
        assert frame_level_to_index(src.read_at(0.0)) == 0
        assert frame_level_to_index(src.read_at(1.25)) == 12
        assert frame_level_to_index(src.read_at(2.95)) == 29
    finally:
        src.close()


def test_samples_at_analysis_fps_not_the_native_fps(video_path):
    src = VideoSource(video_path)
    try:
        samples = drive(FrameSampler(src, analysis_fps=2.0), step=0.05, until=2.9)
        assert [s.loop_time for s in samples] == [0.0, 0.5, 1.0, 1.5, 2.0, 2.5]
        assert [s.video_time for s in samples] == [0.0, 0.5, 1.0, 1.5, 2.0, 2.5]
        assert [frame_level_to_index(s.frame) for s in samples] == [0, 5, 10, 15, 20, 25]
    finally:
        src.close()


def test_default_one_fps_one_sample_per_second(video_path):
    src = VideoSource(video_path)
    try:
        samples = drive(FrameSampler(src, analysis_fps=1.0), step=0.1, until=2.95)
        assert [s.tick for s in samples] == [0, 1, 2]
    finally:
        src.close()


def test_video_loops_on_the_playback_timeline(video_path):
    src = VideoSource(video_path)
    try:
        samples = drive(FrameSampler(src, analysis_fps=1.0), step=0.25, until=7.0)
        assert [round(s.video_time, 3) for s in samples] == [0, 1, 2, 0, 1, 2, 0, 1]
        assert [s.loop_index for s in samples] == [0, 0, 0, 1, 1, 1, 2, 2]
        assert [round(s.loop_time) for s in samples] == [0, 1, 2, 3, 4, 5, 6, 7]  # the loop clock never wraps
    finally:
        src.close()


def test_late_calls_skip_missed_grid_points_instead_of_queueing(video_path):
    src = VideoSource(video_path)
    try:
        sampler = FrameSampler(src, analysis_fps=1.0)
        first = sampler.sample(0.0)
        late = sampler.sample(4.2)  # processing stalled for 4 seconds
        assert (first.tick, late.tick) == (0, 4)
        assert sampler.sample(4.9) is None
        assert sampler.next_due_in(4.9) == pytest.approx(0.1)
    finally:
        src.close()


def test_idle_clock_advance_decodes_nothing_but_position_stays_correct(video_path):
    """While no Case is open the sampler is never called; playback position is just the clock."""
    src = VideoSource(video_path)
    try:
        sampler = FrameSampler(src, analysis_fps=1.0)
        s = sampler.sample(100.0)  # a Case opens after 100 s of idle looping
        assert round(s.video_time, 3) == 100.0 % 3.0 and s.loop_index == 33
        assert frame_level_to_index(s.frame) == src.frame_index_at(100.0 % 3.0)
    finally:
        src.close()


def test_rejects_unreadable_file(tmp_path):
    bad = tmp_path / "not-a-video.avi"
    bad.write_bytes(b"this is not a video")
    with pytest.raises(VideoError):
        VideoSource(bad)
