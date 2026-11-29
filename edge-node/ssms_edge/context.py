"""Context crop for central liveness (attendance cameras only).

Square region centred on the face box with side = 3.2 x max(w, h). If it does
not fit, the square is shifted inside the frame and, if still too large,
shrunk to the frame's shorter side: it stays square so the 256x256 resize
never distorts the face. `context_bbox` is the face box in 256x256 coordinates
(the central MiniFASNet crops 2.7x around it).
"""
from __future__ import annotations

import cv2
import numpy as np

CONTEXT_SCALE = 3.2
CONTEXT_SIZE = 256


def context_square(box, frame_w: int, frame_h: int, scale: float = CONTEXT_SCALE) -> tuple[int, int, int] | None:
    """Return (x0, y0, side) of the square context region in frame pixels."""
    x1, y1, x2, y2 = (float(v) for v in box)
    w, h = x2 - x1, y2 - y1
    if w <= 0 or h <= 0 or frame_w <= 0 or frame_h <= 0:
        return None
    side = max(1, int(round(min(scale * max(w, h), frame_w, frame_h))))
    cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
    x0 = int(round(min(max(cx - side / 2, 0), frame_w - side)))
    y0 = int(round(min(max(cy - side / 2, 0), frame_h - side)))
    return x0, y0, side


def context_crop(frame: np.ndarray, box, scale: float = CONTEXT_SCALE,
                 out_size: int = CONTEXT_SIZE) -> tuple[np.ndarray, list[int]] | None:
    h, w = frame.shape[:2]
    sq = context_square(box, w, h, scale)
    if sq is None:
        return None
    x0, y0, side = sq
    region = frame[y0:y0 + side, x0:x0 + side]
    interp = cv2.INTER_AREA if side > out_size else cv2.INTER_LINEAR
    image = cv2.resize(region, (out_size, out_size), interpolation=interp)
    f = out_size / side
    bx1, by1, bx2, by2 = (float(v) for v in box)
    m = [int(round(min(max(v, 0.0), out_size)))
         for v in ((bx1 - x0) * f, (by1 - y0) * f, (bx2 - x0) * f, (by2 - y0) * f)]
    m[0], m[1] = min(m[0], out_size - 1), min(m[1], out_size - 1)
    m[2], m[3] = max(m[2], m[0] + 1), max(m[3], m[1] + 1)
    return image, m
