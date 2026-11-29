"""ArcFace 5-point alignment. MUST stay numerically identical to backend/src/align.py.

The central embedder assumes this exact transform (contract `arcface-5pt-112-v1`);
tests/test_align_parity.py compares the two implementations pixel-for-pixel.
"""
from __future__ import annotations

import cv2
import numpy as np

ALIGN_VERSION = "arcface-5pt-112-v1"

ARCFACE_DST = np.array(
    [
        [38.2946, 51.6963],  # left eye
        [73.5318, 51.5014],  # right eye
        [56.0252, 71.7366],  # nose tip
        [41.5493, 92.3655],  # left mouth corner
        [70.7299, 92.2041],  # right mouth corner
    ],
    dtype=np.float32,
)


def align_face(image: np.ndarray, landmarks: np.ndarray, output_size: tuple[int, int] = (112, 112)) -> np.ndarray | None:
    """Warp a BGR frame to the 112x112 ArcFace template; None if the transform fails."""
    if image is None or landmarks is None or np.shape(landmarks) != (5, 2):
        return None
    src = np.asarray(landmarks).astype(np.float32)
    matrix, _ = cv2.estimateAffinePartial2D(src, ARCFACE_DST, method=cv2.LMEDS)
    if matrix is None:
        return None
    return cv2.warpAffine(
        image, matrix, output_size,
        flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0,
    )
