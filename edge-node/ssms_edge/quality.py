"""Face quality: measurements, gate and ranking score.

Pose approximation (no 3D model): landmarks are first de-rolled so the eye
line is horizontal.
  * yaw   = atan((nose_x - face_mid_x) / half_inter_ocular), where face_mid_x is
            the mean of the eye-midpoint and mouth-midpoint x. A frontal face has
            the nose on the midline; turning the head moves the nose tip sideways
            roughly proportional to tan(yaw) (nose depth ~ half the eye distance).
  * pitch = atan((t - t0) / 0.5), t = vertical position of the nose between the
            eye line (0) and the mouth line (1), t0 = the ArcFace template value
            (~0.49); 0.5 ~ nose depth / eye-to-mouth height. Positive = looking down.
Both are coarse (roughly +-10 deg) and meant for gating, not measurement.
Degenerate landmarks return (90, 90) so the gate rejects them.
"""
from __future__ import annotations

import math
from dataclasses import asdict, dataclass

import cv2
import numpy as np

from .align import ARCFACE_DST

_EYE_Y = float(ARCFACE_DST[:2, 1].mean())
_T0 = float((ARCFACE_DST[2, 1] - _EYE_Y) / (ARCFACE_DST[3:, 1].mean() - _EYE_Y))


@dataclass(frozen=True)
class FaceQuality:
    det_score: float
    face_px: int
    yaw: float
    pitch: float
    blur: float

    def as_dict(self) -> dict:
        """Values clamped to the crop.v1 CropQuality ranges."""
        d = asdict(self)
        d["det_score"] = float(min(max(d["det_score"], 0.0), 1.0))
        d["face_px"] = int(min(max(d["face_px"], 1), 4096))
        d["yaw"] = float(min(max(d["yaw"], -90.0), 90.0))
        d["pitch"] = float(min(max(d["pitch"], -90.0), 90.0))
        d["blur"] = float(min(max(d["blur"], 0.0), 1e7))
        return d


def estimate_pose(kps) -> tuple[float, float]:
    """Return (yaw, pitch) in degrees from 5 landmarks (see module docstring)."""
    p = np.asarray(kps, dtype=np.float64).reshape(5, 2)
    le, re = p[0], p[1]
    dx, dy = re - le
    half_eye = math.hypot(dx, dy) / 2
    if half_eye < 1e-6:
        return 90.0, 90.0
    roll = math.atan2(dy, dx)
    c, s = math.cos(roll), math.sin(roll)
    rot = np.array([[c, -s], [s, c]])  # row-vector form of a rotation by -roll
    q = (p - (le + re) / 2) @ rot
    eye_mid, nose, mouth_mid = (q[0] + q[1]) / 2, q[2], (q[3] + q[4]) / 2
    height = mouth_mid[1] - eye_mid[1]
    if height <= 1e-6:
        return 90.0, 90.0
    mid_x = (eye_mid[0] + mouth_mid[0]) / 2
    yaw = math.degrees(math.atan((nose[0] - mid_x) / half_eye))
    t = (nose[1] - eye_mid[1]) / height
    pitch = math.degrees(math.atan((t - _T0) / 0.5))
    return float(np.clip(yaw, -90, 90)), float(np.clip(pitch, -90, 90))


def blur_score(aligned_bgr: np.ndarray) -> float:
    """Variance of the Laplacian on the aligned grayscale crop (higher = sharper)."""
    gray = aligned_bgr if aligned_bgr.ndim == 2 else cv2.cvtColor(aligned_bgr, cv2.COLOR_BGR2GRAY)
    return float(cv2.Laplacian(gray, cv2.CV_64F).var())


@dataclass
class QualityGate:
    min_face_px: int = 80
    min_det_score: float = 0.6
    max_abs_yaw: float = 30.0
    max_abs_pitch: float = 25.0
    min_blur: float = 60.0

    def prefilter(self, det_score: float, face_px: int) -> bool:
        """Cheap checks before alignment."""
        return face_px >= self.min_face_px and det_score >= self.min_det_score

    def reject_reason(self, q: FaceQuality) -> str | None:
        if q.face_px < self.min_face_px:
            return "small"
        if q.det_score < self.min_det_score:
            return "det_score"
        if abs(q.yaw) >= self.max_abs_yaw:
            return "yaw"
        if abs(q.pitch) >= self.max_abs_pitch:
            return "pitch"
        if q.blur < self.min_blur:
            return "blur"
        return None

    def score(self, q: FaceQuality) -> float:
        """Scalar in [0, 1] for ranking the candidates of one track."""
        size = min(q.face_px / (2.0 * self.min_face_px), 1.0) if self.min_face_px > 0 else 1.0
        pose = max(0.0, 1.0 - abs(q.yaw) / 90.0) * max(0.0, 1.0 - abs(q.pitch) / 90.0)
        sharp = min(q.blur / (5.0 * self.min_blur), 1.0) if self.min_blur > 0 else 1.0
        return float(q.det_score * (0.4 + 0.6 * size) * pose * (0.5 + 0.5 * sharp))
