from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import numpy as np
import pytest

from src.liveness import LivenessResult
from src.recognizer import FaceRecognizer
from src.vector_store import VectorIdentity, VectorSearchResult


class FakeVectorStore:
    def __init__(self):
        self.results = []
        self.identities = []
        self.upserts = []
        self.deleted = []

    def search(self, organization_id, embedding, *, model_version, limit=1, **filters):
        assert organization_id
        if filters.get("person_ids") == []:
            return []
        return self.results[:limit]

    def upsert_embeddings(self, identity, embeddings, **kwargs):
        self.upserts.append((identity, embeddings))
        return list(kwargs.get("point_ids") or ["point-1"])

    def verify_enrollment(self, organization_id, person_id, point_id, idempotency_key):
        return organization_id == "org-a" and person_id == "person-a"

    def list_identities(self, organization_id):
        return self.identities

    def count_person(self, organization_id, person_id):
        match = next((item for item in self.identities if item["id"] == person_id), None)
        return match["samples"] if match else 0

    def delete_person(self, organization_id, person_id):
        self.deleted.append((organization_id, person_id))
        return 1

    def health_check(self):
        return True


@pytest.fixture()
def recognizer():
    instance = FaceRecognizer.__new__(FaceRecognizer)
    instance.vector_store = FakeVectorStore()
    instance.model_version = "arcface-v1"
    instance.active_identity_checker = lambda _org, _person: True
    instance.input_name = "input"
    instance.session = MagicMock()
    instance.liveness_detector = SimpleNamespace(live_threshold=0.8, spoof_threshold=0.2, model_id="pad")
    instance.temporal_liveness = MagicMock()
    instance.temporal_liveness.update.side_effect = lambda _key, observations: [item[1] for item in observations]
    return instance


def candidate(score):
    return VectorSearchResult("point", "person-a", "Alice", score, "department-a", "student", "arcface-v1")


def test_identity_search_forwards_roster_filter(recognizer):
    recognizer.vector_store.search = MagicMock(return_value=[candidate(0.9)])
    recognizer._identify_embedding("org-a", np.ones(512), 0.4, person_ids=["person-a"])
    assert recognizer.vector_store.search.call_args.kwargs["person_ids"] == ["person-a"]


@pytest.mark.parametrize("score,threshold,matched", [(0.4, 0.4, True), (0.3999, 0.4, False), (0.8001, 0.8, True)])
def test_acceptance_threshold_is_preserved(recognizer, score, threshold, matched):
    recognizer.vector_store.results = [candidate(score)]
    name, person_id, returned_score, decision = recognizer._identify_embedding("org-a", np.ones(512), threshold)
    assert decision is matched
    assert returned_score == round(score, 4)
    assert (name, person_id) == (("Alice", "person-a") if matched else ("Unknown", None))


def test_correct_top_candidate_below_threshold_is_unknown(recognizer):
    recognizer.vector_store.results = [candidate(0.79)]
    assert recognizer._identify_embedding("org-a", np.ones(512), 0.8) == ("Unknown", None, 0.79, False)


@pytest.mark.parametrize("threshold", [-1.0, 0.2999, 0.8001, 1.0, float("nan"), float("inf")])
def test_recognizer_rejects_thresholds_outside_approved_range(recognizer, threshold):
    with pytest.raises(ValueError, match="Similarity threshold"):
        recognizer.recognize(np.zeros((10, 10, 3)), "org-a", threshold=threshold)


def test_empty_gallery_is_unknown(recognizer):
    assert recognizer._identify_embedding("org-a", np.ones(512), 0.4) == ("Unknown", None, 0.0, False)


def test_prepare_enrollment_rejects_no_and_multiple_faces(recognizer):
    recognizer.detect_faces = MagicMock(return_value=[])
    assert recognizer.prepare_enrollment(np.zeros((10, 10, 3)))["status"] == "error"
    recognizer.detect_faces.return_value = [{}, {}]
    assert "Multiple" in recognizer.prepare_enrollment(np.zeros((10, 10, 3)))["message"]


def test_commit_enrollment_passes_verified_metadata(recognizer):
    recognizer.vector_store.identities = [{"id": "person-a", "name": "Alice", "samples": 2}]
    identity = VectorIdentity("org-a", "person-a", "Alice", "department-a", "student", "arcface-v1")
    result = recognizer.commit_enrollment(
        identity, np.ones(512), point_id="point-1", idempotency_key="request-1",
    )
    assert result["samples_count"] == 2
    assert recognizer.vector_store.upserts[0][0] == identity


def test_inactive_or_cross_tenant_candidate_never_matches(recognizer):
    recognizer.vector_store.results = [candidate(0.99)]
    recognizer.active_identity_checker = lambda organization_id, _person_id: organization_id == "org-b"
    assert recognizer._identify_embedding("org-a", np.ones(512), 0.4) == ("Unknown", None, 0.0, False)


def test_recognition_requires_organization_context(recognizer):
    with pytest.raises(ValueError, match="Organization"):
        recognizer.recognize(np.zeros((10, 10, 3)), "")


def test_uploaded_image_bypasses_pad_but_still_runs_identity(recognizer):
    recognizer.detect_faces = MagicMock(return_value=[{"bbox": [0, 0, 8, 8], "landmarks": np.zeros((5, 2))}])
    recognizer.extract_embedding = MagicMock(return_value=np.ones(512))
    recognizer.vector_store.results = [candidate(0.9)]
    with patch("src.recognizer.align_face", return_value=np.zeros((112, 112, 3))):
        result = recognizer.recognize(np.zeros((20, 20, 3)), "org-a", mode="image")
    assert result[0]["matched"] is True
    assert result[0]["liveness"] is None


@pytest.mark.parametrize("status", ["spoof", "uncertain"])
def test_video_pad_blocks_arcface_and_vector_search(recognizer, status):
    face = {"bbox": [0, 0, 8, 8], "landmarks": np.zeros((5, 2))}
    recognizer.detect_faces = MagicMock(return_value=[face])
    observation = LivenessResult(status=status, score=0.1, threshold=0.8, spoof_threshold=0.2, model="pad", frames_evaluated=3)
    recognizer._evaluate_liveness = MagicMock(return_value=observation)
    recognizer.temporal_liveness.update.return_value = [observation]
    recognizer.vector_store.search = MagicMock()
    result = recognizer.recognize(np.zeros((20, 20, 3)), "org-a", mode="video", stream_key="stream-one")
    assert result[0]["matched"] is False
    assert result[0]["similarity"] is None
    recognizer.vector_store.search.assert_not_called()


def test_security_video_skips_pad_and_runs_identity(recognizer):
    face = {"bbox": [0, 0, 8, 8], "landmarks": np.zeros((5, 2))}
    recognizer.detect_faces = MagicMock(return_value=[face])
    recognizer._evaluate_liveness = MagicMock()
    recognizer.extract_embedding = MagicMock(return_value=np.ones(512))
    recognizer.vector_store.results = [candidate(0.9)]
    with patch("src.recognizer.align_face", return_value=np.zeros((112, 112, 3))):
        result = recognizer.recognize(
            np.zeros((20, 20, 3)), "org-a", mode="video",
            stream_key="gate-camera", require_liveness=False,
        )
    assert result[0]["matched"] is True
    assert result[0]["liveness"] is None
    recognizer._evaluate_liveness.assert_not_called()


def test_attendance_fails_closed_when_pad_model_is_unavailable(recognizer):
    face = {"bbox": [0, 0, 8, 8], "landmarks": np.zeros((5, 2))}
    recognizer.detect_faces = MagicMock(return_value=[face])
    recognizer.liveness_detector = None
    recognizer.liveness_load_error = "liveness_model_unavailable"
    recognizer._liveness_initialized = True
    recognizer.vector_store.search = MagicMock()
    result = recognizer.recognize(
        np.zeros((20, 20, 3)), "org-a", mode="video",
        stream_key="class-camera", require_liveness=True,
    )
    assert result[0]["matched"] is False
    assert result[0]["liveness"]["status"] == "uncertain"
    assert result[0]["liveness"]["reason"] == "liveness_model_unavailable"
    recognizer.vector_store.search.assert_not_called()


def test_delete_is_scoped_by_organization_and_person(recognizer):
    result = recognizer.delete_identity("org-a", "person-a", "Alice")
    assert result["removed_samples"] == 1
    assert recognizer.vector_store.deleted == [("org-a", "person-a")]
