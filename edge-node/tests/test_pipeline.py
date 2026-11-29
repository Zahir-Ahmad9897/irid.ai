"""End-to-end pipeline with a fake detector and fake sender (no model/camera/network)."""
import uuid

import numpy as np
import pytest

from helpers import backend_import, face_det
from ssms_edge.config import EdgeConfig
from ssms_edge.pipeline import Pipeline


class FakeDetector:
    def __init__(self):
        self.faces = []
        self.calls = 0

    def detect(self, image):
        self.calls += 1
        return list(self.faces)


class FakeSender:
    def __init__(self):
        self.messages = []

    def enqueue(self, message, captured_at):
        self.messages.append(message)


def _cfg(**kw):
    cfg = EdgeConfig(central_url="https://c", device_id=str(uuid.uuid4()), camera_id=str(uuid.uuid4()), **kw)
    cfg.validate(require_secret=False)
    return cfg


def _run(pipe, det, frames_with_face, frames_after=15, fps=10, wall0=1.7e9):
    rng = np.random.default_rng(3)
    t = 0.0
    for i in range(frames_with_face + frames_after):
        det.faces = [face_det(320 + i, 240, 140)] if i < frames_with_face else []
        frame = rng.integers(0, 256, (480, 640, 3), dtype=np.uint8)
        pipe.process_frame(frame, t, wall0 + t)
        t += 1 / fps


@pytest.mark.parametrize("send_context", [False, True])
def test_person_pass_produces_early_best_final(send_context):
    det, sender = FakeDetector(), FakeSender()
    pipe = Pipeline(_cfg(send_context=send_context), det, sender, boot_epoch=99)
    _run(pipe, det, frames_with_face=20)  # 2 s visible, then leaves
    kinds = [m["kind"] for m in sender.messages]
    assert kinds == ["early", "best", "final"]
    assert {m["track_id"] for m in sender.messages} == {"99-1"}
    assert all((m["context_bbox"] is not None) == send_context for m in sender.messages)
    contract = backend_import("src.edge.contract")
    for m in sender.messages:
        contract.CropMessage.model_validate(m)


def test_low_quality_faces_send_nothing():
    det, sender = FakeDetector(), FakeSender()
    pipe = Pipeline(_cfg(), det, sender)
    rng = np.random.default_rng(0)
    for i in range(20):
        det.faces = [face_det(320, 240, 60)]  # below min_face_px
        pipe.process_frame(rng.integers(0, 256, (480, 640, 3), dtype=np.uint8), i * 0.1, 0.0)
    pipe.shutdown()
    assert sender.messages == []


def test_shutdown_flushes_final():
    det, sender = FakeDetector(), FakeSender()
    pipe = Pipeline(_cfg(), det, sender)
    _run(pipe, det, frames_with_face=5, frames_after=0)
    pipe.shutdown()
    assert [m["kind"] for m in sender.messages] == ["early", "final"]


def test_static_scene_skips_detection():
    det, sender = FakeDetector(), FakeSender()
    pipe = Pipeline(_cfg(), det, sender)
    frame = np.full((480, 640, 3), 100, np.uint8)
    for i in range(15):
        pipe.process_frame(frame, i * 0.1, 0.0)
    assert det.calls == 1  # first frame only; forced re-check is at 2 s


def test_roi_offsets_detections():
    class RoiDetector(FakeDetector):
        def detect(self, image):
            self.shape = image.shape
            return [face_det(100, 100, 140)]

    det, sender = RoiDetector(), FakeSender()
    pipe = Pipeline(_cfg(roi=[200, 50, 400, 400]), det, sender)
    pipe.process_frame(np.random.default_rng(0).integers(0, 256, (480, 640, 3), dtype=np.uint8), 0.0, 1.7e9)
    assert det.shape[:2] == (400, 400)
    assert pipe.tracker.active[0].box[0] == pytest.approx(100 - 70 + 200)
