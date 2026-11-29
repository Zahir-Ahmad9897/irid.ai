import numpy as np
import pytest

from helpers import backend_import, face_det
from ssms_edge import align as edge_align


def test_template_points_identical():
    backend = backend_import("src.align")
    assert np.array_equal(edge_align.ARCFACE_DST, backend.ARCFACE_DST)
    assert edge_align.ARCFACE_DST.dtype == backend.ARCFACE_DST.dtype


@pytest.mark.parametrize("seed", range(6))
def test_aligned_pixels_identical(seed):
    backend = backend_import("src.align")
    rng = np.random.default_rng(seed)
    frame = rng.integers(0, 256, (480, 640, 3), dtype=np.uint8)
    det = face_det(cx=rng.uniform(100, 540), cy=rng.uniform(100, 380), size=rng.uniform(60, 200))
    kps = det.kps + rng.normal(0, 2.0, (5, 2)).astype(np.float32)
    ours = edge_align.align_face(frame, kps)
    theirs = backend.align_face(frame, kps)
    assert ours.shape == (112, 112, 3)
    assert np.array_equal(ours, theirs)


def test_invalid_landmarks():
    assert edge_align.align_face(np.zeros((10, 10, 3), np.uint8), np.zeros((4, 2))) is None
