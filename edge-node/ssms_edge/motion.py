"""Motion gate: skip face detection on static scenes.

Works on a downscaled, blurred grayscale ROI. A frame counts as "moving" when
the fraction of pixels whose absolute difference from the previous frame
exceeds `pixel_delta` is at least `min_changed_ratio`. Detection is still
forced at least every `max_interval_s` seconds so a person who walks in while
the gate is closed is never missed for long.
"""
from __future__ import annotations

import cv2
import numpy as np


def crop_roi(image: np.ndarray, roi) -> tuple[np.ndarray, int, int]:
    """Return (sub-image, x0, y0) for roi=[x, y, w, h] clipped to the frame."""
    if roi is None:
        return image, 0, 0
    h, w = image.shape[:2]
    x, y, rw, rh = (int(v) for v in roi)
    x0, y0 = min(max(x, 0), w - 1), min(max(y, 0), h - 1)
    x1, y1 = min(x0 + rw, w), min(y0 + rh, h)
    return image[y0:y1, x0:x1], x0, y0


class MotionGate:
    def __init__(self, roi=None, width: int = 160, pixel_delta: int = 25,
                 min_changed_ratio: float = 0.005, max_interval_s: float = 2.0):
        self.roi = roi
        self.width = width
        self.pixel_delta = pixel_delta
        self.min_changed_ratio = min_changed_ratio
        self.max_interval_s = max_interval_s
        self._prev: np.ndarray | None = None
        self._last_detect: float | None = None
        self.last_ratio = 0.0

    def _prep(self, image: np.ndarray) -> np.ndarray:
        sub, _, _ = crop_roi(image, self.roi)
        h, w = sub.shape[:2]
        scale = self.width / max(w, 1)
        small = cv2.resize(sub, (self.width, max(1, int(round(h * scale)))), interpolation=cv2.INTER_AREA)
        if small.ndim == 3:
            small = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
        return cv2.GaussianBlur(small, (5, 5), 0)

    def should_detect(self, image: np.ndarray, now: float) -> bool:
        small = self._prep(image)
        prev, self._prev = self._prev, small
        if prev is None or prev.shape != small.shape:
            moving = True
            self.last_ratio = 1.0
        else:
            changed = cv2.absdiff(small, prev) > self.pixel_delta
            self.last_ratio = float(np.count_nonzero(changed)) / changed.size
            moving = self.last_ratio >= self.min_changed_ratio
        if not moving and (self._last_detect is None or now - self._last_detect >= self.max_interval_s):
            moving = True
        if moving:
            self._last_detect = now
        return moving
