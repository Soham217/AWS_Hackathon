from safehaven_worker.tracker import IouTracker, iou


def tracker(**kw):
    ids = iter(f"s{i}" for i in range(1000))
    return IouTracker(kw.get("iou", 0.3), kw.get("gap", 3.0), id_factory=lambda: next(ids))


def test_iou_values():
    assert iou((0, 0, 0.5, 0.5), (0, 0, 0.5, 0.5)) == 1.0
    assert iou((0, 0, 0.2, 0.2), (0.5, 0.5, 0.2, 0.2)) == 0.0
    assert abs(iou((0, 0, 0.2, 0.2), (0.1, 0, 0.2, 0.2)) - (0.1 * 0.2) / (0.08 - 0.02)) < 1e-9


def test_new_boxes_create_new_sightings():
    t = tracker()
    matched, expired = t.update([(0.1, 0.1, 0.1, 0.2), (0.6, 0.5, 0.1, 0.2)], 0.0)
    assert sorted(tr.sighting_id for tr, _ in matched) == ["s0", "s1"]
    assert expired == []


def test_person_is_one_sighting_across_consecutive_frames():
    t = tracker()
    first, _ = t.update([(0.10, 0.10, 0.10, 0.20)], 0.0)
    second, _ = t.update([(0.11, 0.10, 0.10, 0.20)], 1.0)
    third, _ = t.update([(0.13, 0.11, 0.10, 0.20)], 2.0)
    ids = {m[0][0].sighting_id for m in (first, second, third)}
    assert ids == {"s0"}
    assert third[0][0].hits == 3 and third[0][0].first_seen == 0.0 and third[0][0].last_seen == 2.0


def test_two_people_keep_their_own_ids_when_order_changes():
    t = tracker()
    t.update([(0.1, 0.1, 0.1, 0.2), (0.7, 0.1, 0.1, 0.2)], 0.0)
    matched, _ = t.update([(0.71, 0.1, 0.1, 0.2), (0.11, 0.1, 0.1, 0.2)], 1.0)
    by_box = {bi: tr.sighting_id for tr, bi in matched}
    assert by_box == {0: "s1", 1: "s0"}


def test_box_that_jumps_starts_a_new_sighting():
    t = tracker()
    t.update([(0.1, 0.1, 0.1, 0.2)], 0.0)
    matched, _ = t.update([(0.8, 0.7, 0.1, 0.2)], 1.0)
    assert matched[0][0].sighting_id == "s1"


def test_track_expires_after_gap_and_returning_person_is_a_new_sighting():
    t = tracker(gap=3.0)
    t.update([(0.1, 0.1, 0.1, 0.2)], 0.0)
    _, expired = t.update([], 3.0)
    assert expired == []  # gap equals the limit: still alive
    _, expired = t.update([], 3.5)
    assert expired == ["s0"]
    matched, _ = t.update([(0.1, 0.1, 0.1, 0.2)], 4.0)
    assert matched[0][0].sighting_id == "s1"


def test_short_gap_keeps_the_sighting():
    t = tracker(gap=3.0)
    t.update([(0.1, 0.1, 0.1, 0.2)], 0.0)
    t.update([], 1.0)
    matched, _ = t.update([(0.1, 0.1, 0.1, 0.2)], 2.0)
    assert matched[0][0].sighting_id == "s0"


def test_reset_drops_all_tracks():
    t = tracker()
    t.update([(0.1, 0.1, 0.1, 0.2)], 0.0)
    assert t.reset() == ["s0"]
    matched, _ = t.update([(0.1, 0.1, 0.1, 0.2)], 1.0)
    assert matched[0][0].sighting_id == "s1"
