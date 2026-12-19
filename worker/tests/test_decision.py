import pytest

from safehaven_worker.decision import (
    MatchConfig,
    SignalInputs,
    is_pass,
    match_score,
    window_alert,
)


def make_cfg(**over) -> MatchConfig:
    base = dict(weight_face=0.6, weight_description=0.4, match_threshold=70, min_face_similarity=80,
                window_size=5, required_passes=3)
    base.update(over)
    return MatchConfig(**base)


class TestMatchScore:
    def test_description_alone_when_no_face(self):
        r = match_score(SignalInputs(description_score=83), make_cfg())
        assert r.match_score == 83
        assert not r.face_used and r.description_used
        assert (r.weight_face, r.weight_description) == (0.0, 1.0)

    def test_face_unusable_drops_face_even_with_high_similarity(self):
        r = match_score(SignalInputs(description_score=50, face_similarity=99, face_usable=False), make_cfg())
        assert r.match_score == 50 and not r.face_used

    def test_face_below_min_similarity_is_dropped(self):
        r = match_score(SignalInputs(description_score=50, face_similarity=79.9, face_usable=True), make_cfg())
        assert r.match_score == 50 and not r.face_used

    def test_face_at_min_similarity_is_used(self):
        r = match_score(SignalInputs(description_score=50, face_similarity=80, face_usable=True), make_cfg())
        assert r.face_used
        assert r.match_score == pytest.approx(0.6 * 80 + 0.4 * 50)

    def test_blend_uses_configured_weights(self):
        r = match_score(SignalInputs(description_score=60, face_similarity=90, face_usable=True), make_cfg())
        assert r.match_score == pytest.approx(0.6 * 90 + 0.4 * 60)
        r2 = match_score(SignalInputs(description_score=60, face_similarity=90, face_usable=True),
                         make_cfg(weight_face=0.2, weight_description=0.8))
        assert r2.match_score == pytest.approx(0.2 * 90 + 0.8 * 60)

    def test_weights_are_renormalised_when_they_do_not_sum_to_one(self):
        r = match_score(SignalInputs(description_score=60, face_similarity=90, face_usable=True),
                        make_cfg(weight_face=3, weight_description=1))
        assert r.weight_face == pytest.approx(0.75) and r.weight_description == pytest.approx(0.25)
        assert r.match_score == pytest.approx(0.75 * 90 + 0.25 * 60)

    def test_description_weight_zero_still_uses_description_alone_without_face(self):
        r = match_score(SignalInputs(description_score=40), make_cfg(weight_face=1.0, weight_description=0.0))
        assert r.match_score == 40

    @pytest.mark.parametrize("bad", [-1, 100.5])
    def test_rejects_out_of_range_description(self, bad):
        with pytest.raises(ValueError):
            match_score(SignalInputs(description_score=bad), make_cfg())


class TestWindowRule:
    def test_three_of_last_five_raises(self):
        assert window_alert([10, 80, 90, 20, 75], make_cfg())

    def test_two_of_five_does_not(self):
        assert not window_alert([80, 90, 10, 20, 30], make_cfg())

    def test_only_the_last_five_count(self):
        # three passes exist but only two fall inside the last five frames
        assert not window_alert([90, 90, 90, 10, 10, 10, 80, 80], make_cfg())
        assert window_alert([10, 10, 90, 90, 90], make_cfg())

    def test_young_sighting_needs_required_passes_in_the_frames_it_has(self):
        assert not window_alert([80, 80], make_cfg())
        assert window_alert([80, 80, 80], make_cfg())

    def test_score_equal_to_threshold_passes(self):
        assert is_pass(70, make_cfg()) and not is_pass(69.99, make_cfg())
        assert window_alert([70, 70, 70], make_cfg())

    def test_empty_history_never_alerts(self):
        assert not window_alert([], make_cfg())

    def test_threshold_change_flips_the_outcome(self):
        scores = [72, 74, 71, 40, 30]
        assert window_alert(scores, make_cfg(match_threshold=70))
        assert not window_alert(scores, make_cfg(match_threshold=75))

    def test_window_config_changes_the_outcome(self):
        scores = [80, 80, 10, 10, 10]
        assert not window_alert(scores, make_cfg(window_size=5, required_passes=3))
        assert window_alert(scores, make_cfg(window_size=5, required_passes=2))
        assert not window_alert(scores, make_cfg(window_size=2, required_passes=2))


def test_end_to_end_threshold_flip_through_match_score():
    """Description-only Match Scores from the same Candidate frames flip with the config threshold."""
    scores = [match_score(SignalInputs(description_score=s), make_cfg()).match_score for s in (72, 73, 74)]
    assert window_alert(scores, make_cfg(match_threshold=70))
    assert not window_alert(scores, make_cfg(match_threshold=80))
