import re

import numpy as np

from ssms_edge.tracker import IoUTracker, iou_matrix
from helpers import face_det


def test_iou_matrix_basic():
    m = iou_matrix([[0, 0, 10, 10]], [[0, 0, 10, 10], [5, 0, 15, 10], [20, 20, 30, 30]])
    assert np.allclose(m, [[1.0, 50 / 150, 0.0]])


def test_stable_ids_and_format():
    t = IoUTracker(boot_epoch=1700000000)
    (tr, _), = t.update([face_det(100, 100)], 0.0)[0]
    for i in range(1, 10):
        matched, ended = t.update([face_det(100 + 3 * i, 100)], i * 0.1)
        assert [m[0].track_id for m in matched] == [tr.track_id] and not ended
    assert tr.track_id == "1700000000-1"
    assert re.fullmatch(r"[A-Za-z0-9_.:-]{1,64}", tr.track_id)
    assert tr.hits == 10


def test_low_iou_starts_new_track():
    t = IoUTracker(boot_epoch=1)
    t.update([face_det(100, 100, size=100)], 0.0)
    matched, _ = t.update([face_det(300, 300, size=100)], 0.1)
    assert matched[0][0].track_id == "1-2"
    assert len(t.active) == 2


def test_greedy_matching_two_people():
    t = IoUTracker(boot_epoch=1)
    t.update([face_det(100, 100), face_det(400, 100)], 0.0)
    matched, _ = t.update([face_det(405, 100), face_det(105, 100)], 0.1)
    ids = {m[0].track_id: float(m[1].box[0]) for m in matched}
    assert ids["1-1"] < 200 < ids["1-2"]


def test_track_ends_after_lost_seconds():
    t = IoUTracker(lost_seconds=1.0, boot_epoch=1)
    t.update([face_det()], 0.0)
    assert t.update([], 0.9)[1] == []
    _, ended = t.update([], 1.01)
    assert [e.track_id for e in ended] == ["1-1"] and not t.active
    # a reappearing face gets a fresh id
    matched, _ = t.update([face_det()], 1.2)
    assert matched[0][0].track_id == "1-2"


def test_flush_ends_all():
    t = IoUTracker(boot_epoch=1)
    t.update([face_det(100, 100), face_det(400, 300)], 0.0)
    assert len(t.flush()) == 2 and not t.active
