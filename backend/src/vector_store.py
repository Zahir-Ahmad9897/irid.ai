"""Tenant-scoped biometric vector storage seam and Qdrant adapter."""

from __future__ import annotations

import math
import os
import threading
import time
from dataclasses import dataclass
from typing import Protocol, Sequence
from uuid import uuid4

import numpy as np
from qdrant_client import QdrantClient, models
from qdrant_client.http.exceptions import UnexpectedResponse

from src.config import EMBEDDING_DIM


class VectorStoreError(RuntimeError):
    """Safe vector-store failure that callers must treat as fail-closed."""


class VectorValidationError(ValueError):
    """Embedding or tenant metadata violates the vector-store interface."""


@dataclass(frozen=True)
class VectorIdentity:
    organization_id: str
    person_id: str
    display_name: str
    department_id: str | None
    person_type: str
    model_version: str


@dataclass(frozen=True)
class VectorSearchResult:
    point_id: str
    person_id: str
    display_name: str
    score: float
    department_id: str | None
    person_type: str
    model_version: str


class VectorStore(Protocol):
    def upsert_embeddings(self, identity: VectorIdentity, embeddings: Sequence[np.ndarray], *, point_ids: Sequence[str] | None = None, idempotency_key: str | None = None) -> list[str]: ...
    def verify_enrollment(self, organization_id: str, person_id: str, point_id: str, idempotency_key: str) -> bool: ...
    def search(self, organization_id: str, embedding: np.ndarray, *, model_version: str, limit: int = 1, department_ids: list[str] | None = None, person_ids: list[str] | None = None) -> list[VectorSearchResult]: ...
    def delete_person(self, organization_id: str, person_id: str) -> int: ...
    def delete_organization(self, organization_id: str) -> int: ...
    def delete_identity_reference(self, organization_id: str, reference: str) -> int: ...
    def list_identities(self, organization_id: str) -> list[dict]: ...
    def health_check(self) -> bool: ...


def normalized_vector(value: np.ndarray | Sequence[float]) -> list[float]:
    vector = np.asarray(value, dtype=np.float32).reshape(-1)
    if vector.size != EMBEDDING_DIM:
        raise VectorValidationError(f"Expected a {EMBEDDING_DIM}-dimensional embedding.")
    if not np.isfinite(vector).all():
        raise VectorValidationError("Embedding contains a non-finite value.")
    norm = float(np.linalg.norm(vector))
    if not math.isfinite(norm) or norm <= 0:
        raise VectorValidationError("Embedding norm must be positive and finite.")
    return (vector / norm).tolist()


def _required(value: str, field: str) -> str:
    clean = str(value or "").strip()
    if not clean:
        raise VectorValidationError(f"{field} is required.")
    return clean


class QdrantVectorStore:
    """Qdrant adapter with mandatory organization filters on every operation."""

    def __init__(
        self,
        *,
        client: QdrantClient | None = None,
        url: str | None = None,
        api_key: str | None = None,
        collection_name: str | None = None,
        timeout_seconds: float | None = None,
        retry_attempts: int | None = None,
        ensure_collection: bool = True,
    ) -> None:
        self.collection_name = collection_name or os.getenv("QDRANT_COLLECTION", "iridai_arcface_v1")
        self.retry_attempts = max(1, retry_attempts or int(os.getenv("QDRANT_RETRY_ATTEMPTS", "3")))
        self._client_lock = threading.RLock()
        timeout = timeout_seconds or float(os.getenv("QDRANT_TIMEOUT_SECONDS", "5"))
        qdrant_url = url or os.getenv("QDRANT_URL", "http://qdrant:6333")
        qdrant_path = os.getenv("QDRANT_PATH")
        self._needs_lock = client is not None or qdrant_url == ":memory:" or bool(qdrant_path)
        if client:
            self.client = client
        elif qdrant_url == ":memory:":
            self.client = QdrantClient(location=":memory:")
        elif qdrant_path:
            self.client = QdrantClient(path=qdrant_path)
        else:
            self.client = QdrantClient(
                url=qdrant_url,
                api_key=api_key or os.getenv("QDRANT_API_KEY") or None,
                timeout=timeout,
            )
        if ensure_collection:
            self._ensure_collection()
    

    @staticmethod
    def _tenant_filter(organization_id: str, *conditions: models.Condition) -> models.Filter:
        organization_id = _required(organization_id, "organization_id")
        return models.Filter(must=[
            models.FieldCondition(key="organization_id", match=models.MatchValue(value=organization_id)),
            *conditions,
        ])

    def _call(self, operation, *, retry: bool = True):
        attempts = self.retry_attempts if retry else 1
        for attempt in range(attempts):
            try:
                # The embedded test adapter is not thread-safe. This also keeps each
                # remote-client call atomic without holding the lock during backoff.
                if self._needs_lock:
                    with self._client_lock:
                        return operation()
                return operation()
            except (UnexpectedResponse, OSError, TimeoutError) as exc:
                if attempt + 1 >= attempts:
                    raise VectorStoreError("Biometric vector service is unavailable.") from exc
                time.sleep(0.1 * (2 ** attempt))
            except Exception as exc:
                raise VectorStoreError("Biometric vector operation failed.") from exc

    def _ensure_collection(self) -> None:
        def ensure():
            if not self.client.collection_exists(self.collection_name):
                self.client.create_collection(
                    collection_name=self.collection_name,
                    vectors_config=models.VectorParams(size=EMBEDDING_DIM, distance=models.Distance.COSINE, on_disk=True),
                    on_disk_payload=True,
                )
                for field in ("organization_id", "person_id", "model_version"):
                    self.client.create_payload_index(
                        collection_name=self.collection_name,
                        field_name=field,
                        field_schema=models.PayloadSchemaType.KEYWORD,
                    )
            info = self.client.get_collection(self.collection_name)
            vector_config = info.config.params.vectors
            if getattr(vector_config, "size", None) != EMBEDDING_DIM or getattr(vector_config, "distance", None) != models.Distance.COSINE:
                raise VectorStoreError("Qdrant collection is incompatible with ArcFace embeddings.")
            if "department_id" not in (info.payload_schema or {}):
                self.client.create_payload_index(
                    collection_name=self.collection_name,
                    field_name="department_id",
                    field_schema=models.PayloadSchemaType.KEYWORD,
                )
        self._call(ensure)

    def upsert_embeddings(self, identity: VectorIdentity, embeddings: Sequence[np.ndarray], *, point_ids: Sequence[str] | None = None, idempotency_key: str | None = None) -> list[str]:
        organization_id = _required(identity.organization_id, "organization_id")
        person_id = _required(identity.person_id, "person_id")
        display_name = _required(identity.display_name, "display_name")
        model_version = _required(identity.model_version, "model_version")
        vectors = [normalized_vector(item) for item in embeddings]
        if not vectors:
            raise VectorValidationError("At least one embedding is required.")
        point_ids = list(point_ids) if point_ids is not None else [str(uuid4()) for _ in vectors]
        if len(point_ids) != len(vectors) or len(set(point_ids)) != len(point_ids):
            raise VectorValidationError("Vector point IDs must map one-to-one with embeddings.")
        payload = {
            "organization_id": organization_id,
            "person_id": person_id,
            "display_name": display_name,
            "department_id": str(identity.department_id) if identity.department_id else None,
            "person_type": _required(identity.person_type, "person_type"),
            "model_version": model_version,
            "enrollment_idempotency_key": idempotency_key,
        }
        points = [models.PointStruct(id=point_id, vector=vector, payload=payload) for point_id, vector in zip(point_ids, vectors)]
        self._call(lambda: self.client.upsert(collection_name=self.collection_name, points=points, wait=True))
        return point_ids

    def verify_enrollment(self, organization_id: str, person_id: str, point_id: str, idempotency_key: str) -> bool:
        organization_id = _required(organization_id, "organization_id")
        person_id = _required(person_id, "person_id")
        idempotency_key = _required(idempotency_key, "idempotency_key")
        points = self._call(lambda: self.client.retrieve(
            collection_name=self.collection_name, ids=[point_id],
            with_payload=True, with_vectors=False,
        ))
        if len(points) != 1:
            return False
        payload = points[0].payload or {}
        return (
            str(payload.get("organization_id")) == organization_id
            and str(payload.get("person_id")) == person_id
            and str(payload.get("enrollment_idempotency_key")) == idempotency_key
        )

    def search(self, organization_id: str, embedding: np.ndarray, *, model_version: str, limit: int = 1, department_ids: list[str] | None = None, person_ids: list[str] | None = None) -> list[VectorSearchResult]:
        if limit < 1 or limit > 100:
            raise VectorValidationError("Search limit must be between 1 and 100.")
        query_filter = self._tenant_filter(
            organization_id,
            models.FieldCondition(key="model_version", match=models.MatchValue(value=_required(model_version, "model_version"))),
        )
        if department_ids is not None:
            if not department_ids:
                return []
            query_filter.must.append(models.FieldCondition(key="department_id", match=models.MatchAny(any=department_ids)))
        if person_ids is not None:
            if not person_ids:
                return []
            query_filter.must.append(models.FieldCondition(key="person_id", match=models.MatchAny(any=person_ids)))
        response = self._call(lambda: self.client.query_points(
            collection_name=self.collection_name,
            query=normalized_vector(embedding),
            query_filter=query_filter,
            limit=limit,
            with_payload=True,
            with_vectors=False,
        ))
        return [VectorSearchResult(
            point_id=str(point.id),
            person_id=str(point.payload["person_id"]),
            display_name=str(point.payload["display_name"]),
            score=float(point.score),
            department_id=str(point.payload["department_id"]) if point.payload.get("department_id") else None,
            person_type=str(point.payload.get("person_type") or "unknown"),
            model_version=str(point.payload["model_version"]),
        ) for point in response.points]

    def _count(self, query_filter: models.Filter) -> int:
        result = self._call(lambda: self.client.count(collection_name=self.collection_name, count_filter=query_filter, exact=True))
        return int(result.count)

    def delete_person(self, organization_id: str, person_id: str) -> int:
        query_filter = self._tenant_filter(
            organization_id,
            models.FieldCondition(key="person_id", match=models.MatchValue(value=_required(person_id, "person_id"))),
        )
        count = self._count(query_filter)
        if count:
            self._call(lambda: self.client.delete(collection_name=self.collection_name, points_selector=query_filter, wait=True))
        return count

    def delete_organization(self, organization_id: str) -> int:
        query_filter = self._tenant_filter(organization_id)
        count = self._count(query_filter)
        if count:
            self._call(lambda: self.client.delete(collection_name=self.collection_name, points_selector=query_filter, wait=True))
        return count

    def delete_department(self, organization_id: str, department_id: str) -> int:
        """Delete every vector in one tenant department without crossing tenant scope."""
        query_filter = self._tenant_filter(
            organization_id,
            models.FieldCondition(key="department_id", match=models.MatchValue(value=_required(department_id, "department_id"))),
        )
        count = self._count(query_filter)
        if count:
            self._call(lambda: self.client.delete(collection_name=self.collection_name, points_selector=query_filter, wait=True))
        return count

    def delete_identity_reference(self, organization_id: str, reference: str) -> int:
        """Delete a legacy identity using tenant scope plus its historical reference."""
        clean_reference = _required(reference, "identity reference")
        query_filter = self._tenant_filter(organization_id)
        query_filter.should = [
            models.FieldCondition(key="person_id", match=models.MatchValue(value=clean_reference)),
            models.FieldCondition(key="display_name", match=models.MatchValue(value=clean_reference)),
        ]
        count = self._count(query_filter)
        if count:
            self._call(lambda: self.client.delete(collection_name=self.collection_name, points_selector=query_filter, wait=True))
            return count

    def count_person(self, organization_id: str, person_id: str) -> int:
        return self._count(self._tenant_filter(
            organization_id,
            models.FieldCondition(key="person_id", match=models.MatchValue(value=_required(person_id, "person_id"))),
        ))

    def list_identities(self, organization_id: str) -> list[dict]:
        query_filter = self._tenant_filter(organization_id)
        counts: dict[str, dict] = {}
        offset = None
        while True:
            points, offset = self._call(lambda: self.client.scroll(
                collection_name=self.collection_name,
                scroll_filter=query_filter,
                limit=256,
                offset=offset,
                with_payload=True,
                with_vectors=False,
            ))
            for point in points:
                person_id = str(point.payload["person_id"])
                item = counts.setdefault(person_id, {"id": person_id, "name": str(point.payload["display_name"]), "samples": 0})
                item["samples"] += 1
            if offset is None:
                break
        return sorted(counts.values(), key=lambda item: item["name"].casefold())

    def health_check(self) -> bool:
        try:
            return bool(self._call(lambda: self.client.collection_exists(self.collection_name), retry=False))
        except VectorStoreError:
            return False
