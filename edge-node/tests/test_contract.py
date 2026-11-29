"""The messages we build must validate against the backend's crop.v1 model."""
import base64
import time
import uuid
from datetime import datetime, timezone

import cv2
import numpy as np
import pytest

from helpers import backend_import, face_det
from ssms_edge import message as edge_msg
from ssms_edge.align import ALIGN_VERSION, align_face
from ssms_edge.context import context_crop
from ssms_edge.quality import FaceQuality

CAMERA_ID = str(uuid.uuid4())


def _contract():
    pytest.importorskip("pydantic")
    return backend_import("src.edge.contract")


def _candidate(frame, with_context):
    det = face_det(320, 240, 140)
    aligned = align_face(frame, det.kps)
    ctx = context_crop(frame, det.box) if with_context else None
    return edge_msg.CropCandidate(0.8, time.time(), aligned, FaceQuality(0.91, 140, 3.5, -2.0, 512.3), True, ctx)


def test_constants_match_backend():
    c = _contract()
    assert edge_msg.SCHEMA_VERSION == c.SCHEMA_VERSION
    assert ALIGN_VERSION == c.ALIGN_VERSION
    assert edge_msg.MAX_ALIGNED_B64 == c.MAX_ALIGNED_B64 and edge_msg.MAX_CONTEXT_B64 == c.MAX_CONTEXT_B64


@pytest.mark.parametrize("with_context", [False, True])
@pytest.mark.parametrize("kind", ["early", "best", "final"])
def test_message_validates(textured_frame, kind, with_context):
    c = _contract()
    msg = edge_msg.build_crop_message(CAMERA_ID, "1700000000-42", kind, _candidate(textured_frame, with_context))
    parsed = c.CropMessage.model_validate(msg)
    assert parsed.kind == kind and parsed.schema_version == "crop.v1"
    assert parsed.captured_at.tzinfo is not None
    c.check_freshness(parsed.captured_at, datetime.now(timezone.utc))
    assert (parsed.context_bbox is not None) == with_context
    crop = cv2.imdecode(np.frombuffer(base64.b64decode(msg["crop_jpeg_b64"]), np.uint8), cv2.IMREAD_COLOR)
    assert crop.shape == (112, 112, 3)
    if with_context:
        ctx = cv2.imdecode(np.frombuffer(base64.b64decode(msg["context_jpeg_b64"]), np.uint8), cv2.IMREAD_COLOR)
        assert ctx.shape == (256, 256, 3)


def test_exact_key_set():
    msg = edge_msg.build_crop_message(CAMERA_ID, "t-1", "early",
                                      _candidate(np.zeros((480, 640, 3), np.uint8), False))
    assert set(msg) == {"message_id", "schema", "camera_id", "track_id", "kind", "captured_at", "crop_jpeg_b64",
                        "context_jpeg_b64", "context_bbox", "quality", "night_mode", "align_version"}
    assert set(msg["quality"]) == {"det_score", "face_px", "yaw", "pitch", "blur"}
    assert msg["captured_at"].endswith("+00:00")
    uuid.UUID(msg["message_id"])
