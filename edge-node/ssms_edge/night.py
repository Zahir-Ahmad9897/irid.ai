"""Night/IR mode detection.

IR-illuminated cameras deliver (near-)grayscale frames even on a 3-channel
stream, so very low mean HSV saturation means night mode. The check runs at
most every `interval_s` seconds; a fixed config value (true/false) overrides it.
"""
from __future__ import annotations

import cv2
import numpy as np


def mean_saturation(image: np.ndarray) -> float:
    if image.ndim == 2 or image.shape[2] == 1:
        return 0.0
    small = cv2.resize(image, (64, 36), interpolation=cv2.INTER_AREA)
    return float(cv2.cvtColor(small, cv2.COLOR_BGR2HSV)[:, :, 1].mean())


class NightModeDetector:
    def __init__(self, mode: bool | str = "auto", sat_threshold: float = 12.0, interval_s: float = 5.0):
        self.mode = mode
        self.sat_threshold = sat_threshold
        self.interval_s = interval_s
        self._value = False
        self._checked_at: float | None = None

    def update(self, image: np.ndarray, now: float) -> bool:
        if self.mode is True or self.mode is False:
            return self.mode
        if self._checked_at is None or now - self._checked_at >= self.interval_s:
            self._value = mean_saturation(image) < self.sat_threshold
            self._checked_at = now
        return self._value
