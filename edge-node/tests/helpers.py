"""Shared test helpers (tests/ is on sys.path via pytest's rootdir handling)."""
import sys
from pathlib import Path

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT.parent / "backend"
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from ssms_edge.align import ARCFACE_DST  # noqa: E402
from ssms_edge.detector import Detection  # noqa: E402


def backend_import(module: str):
    """Import a backend module (e.g. 'src.align') or skip if unavailable."""
    if not BACKEND.is_dir():
        pytest.skip("backend/ not found next to edge-node/")
    if str(BACKEND) not in sys.path:
        sys.path.insert(0, str(BACKEND))
    return pytest.importorskip(module)


def face_det(cx=200.0, cy=200.0, size=120.0, score=0.9, yaw_shift=0.0) -> Detection:
    """A synthetic frontal detection: ArcFace template scaled to `size` px, centred at (cx, cy)."""
    s = size / 112.0
    kps = (ARCFACE_DST - 56.0) * s + np.array([cx, cy], dtype=np.float32)
    kps[2, 0] += yaw_shift
    half = size / 2
    return Detection(np.array([cx - half, cy - half, cx + half, cy + half], np.float32), score, kps.astype(np.float32))
