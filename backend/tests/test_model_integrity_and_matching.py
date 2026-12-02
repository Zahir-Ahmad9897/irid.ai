"""Fixes verified from the external review of 2026-12-01.

- FR-RECOG-MODEL-PIN-001: ArcFace weights come from a pinned revision and must match a pinned SHA-256.
- ArcFace and alignment inputs are validated instead of failing inside ONNX Runtime.
- Ineligible look-alikes cannot push the eligible best match out of the search window.
- The ignored /recognize threshold field is marked deprecated.
"""

import hashlib
from pathlib import Path
from unittest.mock import MagicMock

import numpy as np
import pytest

from src.align import align_face
from src.config import ARCFACE_MODEL_REVISION, ARCFACE_MODEL_SHA256, DEFAULT_SIMILARITY_THRESHOLD, ONNX_INT8_FILENAME
from src.recognizer import RANK_SEARCH_WINDOW, FaceRecognizer, ModelIntegrityError, resolve_arcface_model
from src.vector_store import VectorSearchResult

LANDMARKS = np.array([[38.3, 51.7], [73.5, 51.5], [56.0, 71.7], [41.5, 92.4], [70.7, 92.2]], dtype=np.float32)


def _write(path: Path, content: bytes) -> str:
    path.write_bytes(content)
    return hashlib.sha256(content).hexdigest()


def test_pinned_hash_and_revision_cover_both_shipped_models():
    assert len(ARCFACE_MODEL_REVISION) == 40
    assert set(ARCFACE_MODEL_SHA256) == {"iresnet50_arcface_int8.onnx", "iresnet50_arcface.onnx"}
    assert all(len(value) == 64 for value in ARCFACE_MODEL_SHA256.values())


def test_local_model_must_match_its_pinned_checksum(tmp_path):
    model = tmp_path / ONNX_INT8_FILENAME
    _write(model, b"tampered weights")
    with pytest.raises(ModelIntegrityError, match="checksum"):
        resolve_arcface_model(model, environment={})


def test_missing_model_is_downloaded_from_the_pinned_revision_then_verified(tmp_path):
    calls = []
    payload = b"synthetic model bytes"

    def downloader(**kwargs):
        calls.append(kwargs)
        target = tmp_path / "cache" / kwargs["filename"]
        target.parent.mkdir(exist_ok=True)
        target.write_bytes(payload)
        return str(target)

    digest = hashlib.sha256(payload).hexdigest()
    resolved = resolve_arcface_model(tmp_path / ONNX_INT8_FILENAME, downloader=downloader, environment={"ARCFACE_MODEL_SHA256": digest})
    assert resolved.read_bytes() == payload
    assert calls[0]["revision"] == ARCFACE_MODEL_REVISION
    assert calls[0]["filename"] == ONNX_INT8_FILENAME

    with pytest.raises(ModelIntegrityError):
        resolve_arcface_model(tmp_path / "missing.onnx", downloader=downloader, environment={})


def test_unknown_model_needs_an_explicit_checksum_and_download_failure_is_reported(tmp_path):
    custom = tmp_path / "custom.onnx"
    digest = _write(custom, b"custom weights")
    with pytest.raises(ModelIntegrityError, match="no pinned checksum"):
        resolve_arcface_model(custom, environment={})
    assert resolve_arcface_model(custom, environment={"ARCFACE_MODEL_SHA256": digest.upper()}) == custom

    def failing(**_kwargs):
        raise OSError("network down")

    with pytest.raises(FileNotFoundError, match="unavailable"):
        resolve_arcface_model(tmp_path / "absent.onnx", downloader=failing, environment={})


@pytest.mark.parametrize("bad", [
    np.zeros((112, 112), dtype=np.uint8),
    np.zeros((112, 112, 4), dtype=np.uint8),
    np.zeros((128, 128, 3), dtype=np.uint8),
    np.zeros((112, 112, 3), dtype=np.float32),
    None,
])
def test_arcface_rejects_inputs_that_are_not_112x112_uint8_bgr(bad):
    recognizer = FaceRecognizer.__new__(FaceRecognizer)
    recognizer.session = MagicMock()
    recognizer.input_name = "input"
    with pytest.raises(ValueError, match="112, 112, 3"):
        recognizer.extract_raw_embedding(bad)
    recognizer.session.run.assert_not_called()


def test_alignment_refuses_unsupported_sizes_and_channels():
    color = np.full((200, 200, 3), 120, dtype=np.uint8)
    aligned = align_face(color, LANDMARKS)
    assert aligned is not None and aligned.shape == (112, 112, 3)
    assert align_face(np.full((200, 200), 120, dtype=np.uint8), LANDMARKS) is None
    assert align_face(np.full((200, 200, 4), 120, dtype=np.uint8), LANDMARKS) is None
    assert align_face(color, LANDMARKS, output_size=(224, 224)) is None


def _hit(person_id, display_name, score):
    return VectorSearchResult(point_id=f"p-{person_id}-{score}", person_id=person_id, display_name=display_name, score=score,
                              department_id=None, person_type="student", model_version="arcface-v1")


class WindowStore:
    def __init__(self, results):
        self.results = results
        self.limits = []

    def search(self, organization_id, embedding, *, model_version, limit=1, **filters):
        self.limits.append(limit)
        return self.results[:limit]


def _recognizer(results, eligible):
    recognizer = FaceRecognizer.__new__(FaceRecognizer)
    recognizer.vector_store = WindowStore(results)
    recognizer.model_version = "arcface-v1"
    checks = []

    def checker(_org, person_id):
        checks.append(person_id)
        return person_id in eligible

    recognizer.active_identity_checker = checker
    return recognizer, checks


def test_ineligible_look_alikes_cannot_hide_the_eligible_match():
    # Five withdrawn people with five templates each fill the old top-20 window.
    results = [_hit(f"withdrawn-{index // 5}", "Withdrawn", 0.9 - index * 0.001)
               for index in range(25)]
    results.append(_hit("student-a", "Student A", 0.7))
    recognizer, checks = _recognizer(results, {"student-a"})
    name, person_id, score, matched = recognizer._identify_embedding("org-a", np.ones(512, dtype=np.float32), DEFAULT_SIMILARITY_THRESHOLD)
    assert (name, person_id, score, matched) == ("Student A", "student-a", 0.7, True)
    assert recognizer.vector_store.limits == [RANK_SEARCH_WINDOW]
    assert checks == ["withdrawn-0", "withdrawn-1", "withdrawn-2", "withdrawn-3", "withdrawn-4", "student-a"], "each person is checked once"


def test_below_threshold_eligible_match_is_still_unknown():
    results = [_hit("student-a", "Student A", 0.2)]
    recognizer, _ = _recognizer(results, {"student-a"})
    assert recognizer._identify_embedding("org-a", np.ones(512, dtype=np.float32), DEFAULT_SIMILARITY_THRESHOLD) == ("Unknown", None, 0.2, False)


def test_recognize_threshold_field_is_documented_as_deprecated():
    from api.main import app
    schema = app.openapi()
    body = schema["paths"]["/recognize"]["post"]["requestBody"]["content"]["multipart/form-data"]["schema"]
    ref = body["$ref"].split("/")[-1]
    threshold = schema["components"]["schemas"][ref]["properties"]["threshold"]
    assert threshold.get("deprecated") is True
    assert "ignored" in threshold["description"].lower()


def _detector_at(path):
    from types import SimpleNamespace
    return SimpleNamespace(models={"detection": SimpleNamespace(model_file=str(path))})


def test_detector_model_must_match_pinned_checksum(tmp_path):
    from src.recognizer import verify_detector_model

    tampered = tmp_path / "det_10g.onnx"
    tampered.write_bytes(b"not the pinned detector")
    with pytest.raises(ModelIntegrityError, match="checksum"):
        verify_detector_model(_detector_at(tampered), environment={})
    with pytest.raises(ModelIntegrityError, match="unavailable"):
        verify_detector_model(_detector_at(tmp_path / "missing.onnx"), environment={})
    other = tmp_path / "other_det.onnx"
    other.write_bytes(b"custom detector")
    with pytest.raises(ModelIntegrityError, match="no pinned checksum"):
        verify_detector_model(_detector_at(other), environment={})
    digest = hashlib.sha256(b"custom detector").hexdigest()
    assert verify_detector_model(_detector_at(other), environment={"SCRFD_DET_SHA256": digest.upper()}) == other
