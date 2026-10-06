from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pytest
from qdrant_client import QdrantClient

from src.vector_store import (
    QdrantVectorStore,
    VectorIdentity,
    VectorStoreError,
    VectorValidationError,
    normalized_vector,
)


def vector(seed: int = 1) -> np.ndarray:
    return np.random.default_rng(seed).normal(size=512).astype(np.float32)


@pytest.fixture()
def store():
    return QdrantVectorStore(
        client=QdrantClient(":memory:"), collection_name="test_arcface",
        retry_attempts=1,
    )


def identity(org="org-a", person="person-a", model="arcface-v1"):
    return VectorIdentity(org, person, f"Name {person}", "department-a", "student", model)


@pytest.mark.parametrize("bad", [np.array([]), np.zeros(512), np.ones(511), np.ones(513), np.full(512, np.nan), np.full(512, np.inf)])
def test_vector_validation_rejects_invalid_values(bad):
    with pytest.raises(VectorValidationError):
        normalized_vector(bad)


def test_normalization_preserves_cosine_direction():
    original = vector()
    normalized = np.asarray(normalized_vector(original))
    assert normalized.shape == (512,)
    assert np.linalg.norm(normalized) == pytest.approx(1.0, abs=1e-6)
    assert np.dot(normalized, original / np.linalg.norm(original)) == pytest.approx(1.0, abs=1e-6)


def test_empty_gallery_returns_no_candidate(store):
    assert store.search("org-a", vector(), model_version="arcface-v1") == []


def test_first_and_multiple_embeddings_are_counted(store):
    store.upsert_embeddings(identity(), [vector(1)])
    store.upsert_embeddings(identity(), [vector(2), vector(3)])
    assert store.list_identities("org-a") == [{"id": "person-a", "name": "Name person-a", "samples": 3}]


def test_deterministic_enrollment_is_idempotent_and_tenant_verified(store):
    point_id = "8ec57b20-31e2-5db0-b91c-47908a47da1a"
    store.upsert_embeddings(identity(), [vector(1)], point_ids=[point_id], idempotency_key="request-1")
    store.upsert_embeddings(identity(), [vector(1)], point_ids=[point_id], idempotency_key="request-1")
    assert store.count_person("org-a", "person-a") == 1
    assert store.verify_enrollment("org-a", "person-a", point_id, "request-1") is True
    assert store.verify_enrollment("org-b", "person-a", point_id, "request-1") is False


def test_multiple_people_return_best_cosine_candidate(store):
    store.upsert_embeddings(identity(person="person-a"), [vector(1)])
    store.upsert_embeddings(identity(person="person-b"), [vector(2)])
    result = store.search("org-a", vector(2), model_version="arcface-v1")
    assert result[0].person_id == "person-b"
    assert result[0].score == pytest.approx(1.0, abs=1e-5)


def test_identical_embeddings_are_isolated_by_organization_filter(store):
    sample = vector(7)
    store.upsert_embeddings(identity(org="org-a", person="a"), [sample])
    store.upsert_embeddings(identity(org="org-b", person="b"), [sample])
    assert store.search("org-a", sample, model_version="arcface-v1")[0].person_id == "a"
    assert store.search("org-b", sample, model_version="arcface-v1")[0].person_id == "b"


def test_session_roster_filter_excludes_closer_outsider(store):
    outsider, roster_member = vector(77), vector(78)
    store.upsert_embeddings(identity(person="outsider"), [outsider])
    store.upsert_embeddings(identity(person="roster-member"), [roster_member])
    unrestricted = store.search("org-a", outsider, model_version="arcface-v1")
    restricted = store.search("org-a", outsider, model_version="arcface-v1", person_ids=["roster-member"])
    assert unrestricted[0].person_id == "outsider"
    assert restricted[0].person_id == "roster-member"
    assert store.search("org-a", outsider, model_version="arcface-v1", person_ids=[]) == []


@pytest.mark.parametrize("org", ["", " ", None])
def test_missing_organization_context_fails_closed(store, org):
    with pytest.raises(VectorValidationError):
        store.search(org, vector(), model_version="arcface-v1")


def test_nonexistent_organization_has_no_results(store):
    store.upsert_embeddings(identity(), [vector()])
    assert store.search("does-not-exist", vector(), model_version="arcface-v1") == []


def test_model_version_mismatch_excludes_stale_vectors(store):
    store.upsert_embeddings(identity(model="old-model"), [vector()])
    assert store.search("org-a", vector(), model_version="new-model") == []


def test_delete_person_is_tenant_scoped_and_idempotent(store):
    sample = vector()
    store.upsert_embeddings(identity(org="org-a", person="same"), [sample])
    store.upsert_embeddings(identity(org="org-b", person="same"), [sample])
    assert store.delete_person("org-a", "same") == 1
    assert store.delete_person("org-a", "same") == 0
    assert store.search("org-a", sample, model_version="arcface-v1") == []
    assert store.search("org-b", sample, model_version="arcface-v1")[0].person_id == "same"


def test_delete_organization_preserves_other_tenants(store):
    store.upsert_embeddings(identity(org="org-a", person="a"), [vector(1), vector(2)])
    store.upsert_embeddings(identity(org="org-b", person="b"), [vector(3)])
    assert store.delete_organization("org-a") == 2
    assert store.list_identities("org-a") == []
    assert store.list_identities("org-b")[0]["id"] == "b"


def test_concurrent_enrollment_and_search_remain_tenant_safe(store):
    def enroll(index):
        store.upsert_embeddings(identity(person=f"p-{index}"), [vector(index + 10)])
    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(enroll, range(20)))
        results = list(pool.map(lambda index: store.search("org-a", vector(index + 10), model_version="arcface-v1")[0].person_id, range(20)))
    assert set(results) == {f"p-{index}" for index in range(20)}


def test_adapter_wraps_unavailable_client_without_leaking_details():
    class BrokenClient:
        def collection_exists(self, _name):
            raise OSError("private endpoint detail")
    with pytest.raises(VectorStoreError, match="unavailable") as caught:
        QdrantVectorStore(client=BrokenClient(), collection_name="x", retry_attempts=1)
    assert "private endpoint" not in str(caught.value)
