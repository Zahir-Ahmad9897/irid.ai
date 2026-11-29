import numpy as np

from ssms_edge.motion import MotionGate, crop_roi
from ssms_edge.night import NightModeDetector, mean_saturation


def _scene(offset=0):
    img = np.full((240, 320, 3), 90, np.uint8)
    img[60:180, 40 + offset:140 + offset] = 230
    return img


def test_static_frames_skip_then_forced_every_2s():
    gate = MotionGate(max_interval_s=2.0)
    assert gate.should_detect(_scene(), 0.0)          # first frame always
    assert not gate.should_detect(_scene(), 0.1)
    assert not gate.should_detect(_scene(), 1.9)
    assert gate.should_detect(_scene(), 2.0)          # forced
    assert not gate.should_detect(_scene(), 2.5)


def test_motion_triggers_detection():
    gate = MotionGate()
    gate.should_detect(_scene(0), 0.0)
    assert gate.should_detect(_scene(60), 0.1)
    assert gate.last_ratio > 0.05


def test_motion_outside_roi_ignored():
    gate = MotionGate(roi=[200, 0, 120, 240])
    gate.should_detect(_scene(0), 0.0)
    assert not gate.should_detect(_scene(30), 0.1)   # box moves only in x<200


def test_crop_roi_clips():
    img = np.zeros((100, 100, 3), np.uint8)
    sub, x0, y0 = crop_roi(img, [80, 90, 50, 50])
    assert (x0, y0) == (80, 90) and sub.shape[:2] == (10, 20)


def test_night_mode_auto_and_fixed():
    gray = np.full((120, 160, 3), 100, np.uint8)
    color = np.zeros((120, 160, 3), np.uint8)
    color[..., 2] = 200
    color[..., 1] = 40
    assert mean_saturation(gray) == 0.0
    det = NightModeDetector("auto", interval_s=5.0)
    assert det.update(gray, 0.0) is True
    assert det.update(color, 1.0) is True              # not re-evaluated yet
    assert det.update(color, 5.0) is False
    assert NightModeDetector(True).update(color, 0.0) is True
    assert NightModeDetector(False).update(gray, 0.0) is False
