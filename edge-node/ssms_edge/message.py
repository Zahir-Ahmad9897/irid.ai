"""Build `crop.v1` messages (must match backend/src/edge/contract.py CropMessage)."""
from __future__ import annotations

import base64
import logging
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone

import cv2
import numpy as np

from .align import ALIGN_VERSION
from .quality import FaceQuality

log = logging.getLogger(__name__)

SCHEMA_VERSION = "crop.v1"
MAX_ALIGNED_B64 = 96 * 1024
MAX_CONTEXT_B64 = 192 * 1024
CROP_JPEG_QUALITY = 95
CONTEXT_JPEG_QUALITY = 95


@dataclass
class CropCandidate:
    score: float
    captured_at: float           # UTC epoch seconds of the source frame
    aligned: np.ndarray          # 112x112 BGR
    quality: FaceQuality
    night_mode: bool
    context: tuple[np.ndarray, list[int]] | None = None


def encode_jpeg_b64(image: np.ndarray, quality: int) -> str:
    ok, buf = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, int(quality)])
    if not ok:
        raise ValueError("JPEG encode failed")
    return base64.b64encode(buf.tobytes()).decode("ascii")


def iso_utc(epoch: float) -> str:
    return datetime.fromtimestamp(epoch, timezone.utc).isoformat(timespec="milliseconds")


def build_crop_message(camera_id: str, track_id: str, kind: str, candidate: CropCandidate) -> dict:
    crop_b64 = encode_jpeg_b64(candidate.aligned, CROP_JPEG_QUALITY)
    if len(crop_b64) > MAX_ALIGNED_B64:
        raise ValueError("aligned crop exceeds the crop.v1 size limit")
    context_b64, context_bbox = None, None
    if candidate.context is not None:
        image, bbox = candidate.context
        for q in (CONTEXT_JPEG_QUALITY, 85, 75):
            context_b64 = encode_jpeg_b64(image, q)
            if len(context_b64) <= MAX_CONTEXT_B64:
                context_bbox = [int(v) for v in bbox]
                break
        else:
            log.warning("context crop too large after re-encode; sending without context")
            context_b64 = None
    return {
        "message_id": str(uuid.uuid4()),
        "schema": SCHEMA_VERSION,
        "camera_id": camera_id,
        "track_id": track_id,
        "kind": kind,
        "captured_at": iso_utc(candidate.captured_at),
        "crop_jpeg_b64": crop_b64,
        "context_jpeg_b64": context_b64,
        "context_bbox": context_bbox,
        "quality": candidate.quality.as_dict(),
        "night_mode": bool(candidate.night_mode),
        "align_version": ALIGN_VERSION,
    }
