import numpy as np

from ssms_edge.align import ARCFACE_DST
from ssms_edge.quality import FaceQuality, QualityGate, blur_score, estimate_pose


def _rot(points, deg, center=(56, 56)):
    a = np.radians(deg)
    r = np.array([[np.cos(a), -np.sin(a)], [np.sin(a), np.cos(a)]])
    return (points - center) @ r.T + center


def test_template_is_frontal():
    yaw, pitch = estimate_pose(ARCFACE_DST)
    assert abs(yaw) < 1.0 and abs(pitch) < 1.0


def test_roll_invariant():
    for deg in (-30, 15, 40):
        yaw, pitch = estimate_pose(_rot(ARCFACE_DST, deg))
        assert abs(yaw) < 1.0 and abs(pitch) < 1.0


def test_yaw_sign_and_magnitude():
    kps = ARCFACE_DST.copy()
    kps[2, 0] += 10  # nose moves right by ~0.57 half eye distance
    yaw, _ = estimate_pose(kps)
    assert 20 < yaw < 40
    kps[2, 0] -= 20
    assert estimate_pose(kps)[0] < -20


def test_pitch_sign():
    kps = ARCFACE_DST.copy()
    kps[2, 1] += 10  # nose lower -> looking down
    assert estimate_pose(kps)[1] > 15
    kps[2, 1] -= 20
    assert estimate_pose(kps)[1] < -15


def test_degenerate_landmarks_rejected():
    assert estimate_pose(np.zeros((5, 2))) == (90.0, 90.0)


def test_blur_sharp_vs_smooth():
    rng = np.random.default_rng(1)
    sharp = rng.integers(0, 256, (112, 112, 3), dtype=np.uint8)
    flat = np.full((112, 112, 3), 128, np.uint8)
    assert blur_score(sharp) > 1000 and blur_score(flat) == 0.0


def test_gate_defaults_and_reasons():
    gate = QualityGate()
    good = FaceQuality(0.9, 120, 5.0, 3.0, 200.0)
    assert gate.reject_reason(good) is None
    assert gate.reject_reason(FaceQuality(0.9, 79, 0, 0, 200)) == "small"
    assert gate.reject_reason(FaceQuality(0.59, 120, 0, 0, 200)) == "det_score"
    assert gate.reject_reason(FaceQuality(0.9, 120, 30, 0, 200)) == "yaw"
    assert gate.reject_reason(FaceQuality(0.9, 120, 0, -25, 200)) == "pitch"
    assert gate.reject_reason(FaceQuality(0.9, 120, 0, 0, 59)) == "blur"
    assert gate.prefilter(0.9, 80) and not gate.prefilter(0.9, 79)


def test_score_ranks_better_faces_higher():
    gate = QualityGate()
    base = gate.score(FaceQuality(0.9, 120, 5, 3, 200))
    assert 0 < base <= 1
    assert gate.score(FaceQuality(0.9, 160, 0, 0, 400)) > base
    assert gate.score(FaceQuality(0.9, 120, 25, 3, 200)) < base
    assert gate.score(FaceQuality(0.7, 120, 5, 3, 200)) < base


def test_as_dict_clamps_to_contract_ranges():
    d = FaceQuality(1.2, 9000, 120.0, -95.0, 2e7).as_dict()
    assert d == {"det_score": 1.0, "face_px": 4096, "yaw": 90.0, "pitch": -90.0, "blur": 1e7}
