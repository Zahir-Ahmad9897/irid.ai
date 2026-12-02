"""SCRFD + ArcFace + PAD recognition pipeline with tenant-scoped vector storage."""

from __future__ import annotations

import hashlib
import logging
import os
import threading
from pathlib import Path
from typing import Any, Dict, List, Optional, Union

import cv2
import numpy as np
import onnxruntime as ort
from huggingface_hub import hf_hub_download
from insightface.app import FaceAnalysis

from src.align import align_face
from src.config import (
    ATTENDANCE_MIN_MARGIN,
    ARCFACE_MODEL_REPO,
    ARCFACE_MODEL_REVISION,
    ARCFACE_MODEL_SHA256,
    ARCFACE_MODEL_VERSION,
    DEFAULT_ONNX_MODEL_PATH,
    DEFAULT_SIMILARITY_THRESHOLD,
    LIVENESS_LIVE_THRESHOLD,
    LIVENESS_SPOOF_THRESHOLD,
    SCRFD_DET_FILENAME,
    SCRFD_DET_SHA256,
    SCRFD_DET_SIZE,
    SCRFD_MODEL_NAME,
    TARGET_IMAGE_SIZE,
    meets_margin,
    validate_similarity_threshold,
)
from src.liveness import (
    LivenessDetector,
    LivenessInferenceError,
    LivenessModelError,
    LivenessResult,
    TemporalLivenessAggregator,
)
from src.vector_store import QdrantVectorStore, VectorIdentity, VectorStore, VectorStoreError, normalized_vector

logger = logging.getLogger(__name__)


# Vector-store maximum per search (src/vector_store.py).
RANK_SEARCH_WINDOW = 100


class ModelIntegrityError(RuntimeError):
    """The ArcFace weights do not match the pinned checksum; recognition stays disabled."""


def _file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def resolve_arcface_model(requested: Union[str, Path], downloader=hf_hub_download, environment=os.environ) -> Path:
    """FR-RECOG-MODEL-PIN-001: return a verified ArcFace model path.

    A missing file is downloaded from the pinned revision. Every file, local or
    downloaded, must match its pinned SHA-256. A file name without a pinned hash
    is accepted only with an explicit ARCFACE_MODEL_SHA256 override.
    """
    path = Path(requested)
    if not path.exists():
        filename = path.name if path.name in ARCFACE_MODEL_SHA256 else next(iter(ARCFACE_MODEL_SHA256))
        try:
            path = Path(downloader(repo_id=ARCFACE_MODEL_REPO, filename=filename, revision=ARCFACE_MODEL_REVISION,
                                   token=environment.get("HF_TOKEN")))
        except Exception as exc:
            raise FileNotFoundError("ArcFace model is unavailable.") from exc
    expected = environment.get("ARCFACE_MODEL_SHA256", "").strip().lower() or ARCFACE_MODEL_SHA256.get(path.name)
    if not expected:
        raise ModelIntegrityError("The ArcFace model has no pinned checksum; set ARCFACE_MODEL_SHA256 to load it.")
    if _file_sha256(path) != expected:
        raise ModelIntegrityError("The ArcFace model failed checksum verification; recognition remains disabled.")
    return path


def verify_detector_model(detector, environment=os.environ) -> Path:
    """FR-RECOG-MODEL-PIN-002: the SCRFD detector loaded by insightface must match its pinned SHA-256."""
    model = getattr(detector, "models", {}).get("detection")
    path = Path(getattr(model, "model_file", "") or "")
    expected = environment.get("SCRFD_DET_SHA256", "").strip().lower() or (SCRFD_DET_SHA256 if path.name == SCRFD_DET_FILENAME else "")
    if not path.is_file():
        raise ModelIntegrityError("The face detector model is unavailable; recognition remains disabled.")
    if not expected:
        raise ModelIntegrityError("The face detector model has no pinned checksum; set SCRFD_DET_SHA256 to load it.")
    if _file_sha256(path) != expected:
        raise ModelIntegrityError("The face detector model failed checksum verification; recognition remains disabled.")
    return path


# FR-ATTEND-MATCH-002: roster status of a class-attendance prediction.
ON_ROSTER = "on_roster"
NOT_IN_CLASS = "not_in_class"


class FaceRecognizer:
    """Heavy biometric inference with vector persistence hidden behind VectorStore."""

    def __init__(
        self,
        onnx_model_path: Union[str, Path] = DEFAULT_ONNX_MODEL_PATH,
        providers: Optional[List[str]] = None,
        liveness_detector: Optional[LivenessDetector] = None,
        temporal_liveness: Optional[TemporalLivenessAggregator] = None,
        vector_store: VectorStore | None = None,
        active_identity_checker=None,
    ) -> None:
        self.onnx_model_path = resolve_arcface_model(onnx_model_path)
        providers = providers or ["CPUExecutionProvider"]

        options = ort.SessionOptions()
        options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        self.session = ort.InferenceSession(str(self.onnx_model_path), options, providers=providers)
        self.input_name = self.session.get_inputs()[0].name
        self.detector = FaceAnalysis(name=SCRFD_MODEL_NAME, allowed_modules=["detection"], providers=providers)
        verify_detector_model(self.detector)
        self.detector.prepare(ctx_id=-1, det_size=SCRFD_DET_SIZE)
        # PAD is loaded lazily so still-image workflows do not pay its
        # model-download, memory, or startup-latency cost.
        self.liveness_detector = liveness_detector
        self.liveness_load_error: Optional[str] = None
        self._liveness_initialized = liveness_detector is not None
        self._liveness_lock = threading.Lock()
        self._providers = providers
        if os.getenv("PRELOAD_LIVENESS", "false").strip().lower() == "true":
            self._ensure_liveness()
        self.temporal_liveness = temporal_liveness or TemporalLivenessAggregator(
            live_threshold=self.liveness_detector.live_threshold if self.liveness_detector else LIVENESS_LIVE_THRESHOLD,
            spoof_threshold=self.liveness_detector.spoof_threshold if self.liveness_detector else LIVENESS_SPOOF_THRESHOLD,
        )
        self.vector_store = vector_store or QdrantVectorStore()
        if active_identity_checker is None:
            from src.db import is_active_biometric_identity
            active_identity_checker = is_active_biometric_identity
        self.active_identity_checker = active_identity_checker
        self.model_version = ARCFACE_MODEL_VERSION
        if os.getenv("WARMUP_MODELS", "false").strip().lower() == "true":
            self.warmup()

    def warmup(self) -> None:
        """Pay one-time ONNX graph/setup cost before the first camera frame."""
        detector_input = np.zeros((SCRFD_DET_SIZE[1], SCRFD_DET_SIZE[0], 3), dtype=np.uint8)
        self.detect_faces(detector_input)
        self.extract_embedding(np.zeros((112, 112, 3), dtype=np.uint8))
        if self.liveness_detector is not None:
            # Use a valid central crop only to initialize the PAD execution
            # graph. Its classification is intentionally discarded.
            self.liveness_detector.evaluate(detector_input, [240, 160, 400, 320])

    def extract_raw_embedding(self, aligned_face_bgr: np.ndarray) -> np.ndarray:
        """ArcFace output before L2 normalization; its norm is a quality signal."""
        expected_shape = (TARGET_IMAGE_SIZE[1], TARGET_IMAGE_SIZE[0], 3)
        if not isinstance(aligned_face_bgr, np.ndarray) or aligned_face_bgr.shape != expected_shape or aligned_face_bgr.dtype != np.uint8:
            raise ValueError(f"ArcFace input must be a {expected_shape} uint8 BGR face crop.")
        rgb = cv2.cvtColor(aligned_face_bgr, cv2.COLOR_BGR2RGB)
        tensor = np.transpose(rgb, (2, 0, 1)).astype(np.float32)
        tensor = np.expand_dims((tensor - 127.5) / 128.0, axis=0)
        return np.asarray(self.session.run(None, {self.input_name: tensor})[0].flatten(), dtype=np.float32)

    def extract_embedding(self, aligned_face_bgr: np.ndarray) -> np.ndarray:
        """Preserve the existing ArcFace RGB, normalization, and L2 preprocessing."""
        embedding = self.extract_raw_embedding(aligned_face_bgr)
        return np.asarray(normalized_vector(embedding), dtype=np.float32)

    def rank_identities(self, organization_id: str, embedding: np.ndarray, *, limit: int = 2,
                        person_ids: Optional[list[str]] = None) -> List[Dict[str, Any]]:
        """Best score per distinct active identity, highest first (multi-template gallery).

        One identity with many templates can fill the whole search window and hide
        the runner-up. Results are sorted, so any identity not returned scores at
        most the lowest returned score: when a full window holds fewer than `limit`
        identities, that score is appended as an anonymous upper bound
        (person_id None) so the margin check stays conservative (SQA D4).
        """
        candidates = self.vector_store.search(
            organization_id, embedding, model_version=self.model_version, limit=RANK_SEARCH_WINDOW,
            **({"person_ids": person_ids} if person_ids is not None else {}),
        )
        ranked: list[dict] = []
        seen: set[str] = set()
        for item in candidates:  # already sorted by score, so the first hit per person is its best
            if item.person_id in seen:
                continue
            seen.add(item.person_id)
            if not self.active_identity_checker(organization_id, item.person_id):
                continue
            ranked.append({"person_id": item.person_id, "display_name": item.display_name,
                           "score": float(item.score)})
            if len(ranked) >= limit:
                break
        if ranked and len(ranked) < limit and len(candidates) >= RANK_SEARCH_WINDOW:
            ranked.append({"person_id": None, "display_name": None,
                           "score": min(float(item.score) for item in candidates)})
        return ranked

    def evaluate_liveness_crop(self, context_bgr: np.ndarray, bbox: List[int]) -> LivenessResult:
        """Single-crop PAD for attendance edge cameras; the track vote happens upstream."""
        return self._evaluate_liveness(context_bgr, bbox)

    def detect_faces(self, image: np.ndarray) -> List[Dict[str, Any]]:
        return [{
            "bbox": face.bbox.astype(int).tolist(),
            "landmarks": face.kps.astype(np.float32),
        } for face in self.detector.get(image)]

    def prepare_enrollment(self, image: np.ndarray) -> dict:
        """Validate one face and compute an embedding without mutating external state."""
        faces = self.detect_faces(image)
        if not faces:
            return {"status": "error", "message": "No face detected in image."}
        if len(faces) > 1:
            return {"status": "error", "message": "Multiple faces detected. Please upload an image with a single face."}
        aligned = align_face(image, faces[0]["landmarks"])
        if aligned is None:
            return {"status": "error", "message": "Face alignment failed."}
        return {"status": "success", "embedding": self.extract_embedding(aligned)}

    def commit_enrollment(self, identity: VectorIdentity, embedding: np.ndarray, *, point_id: str, idempotency_key: str) -> dict:
        point_ids = self.vector_store.upsert_embeddings(
            identity, [embedding], point_ids=[point_id], idempotency_key=idempotency_key,
        )
        if not self.vector_store.verify_enrollment(
            identity.organization_id, identity.person_id, point_id, idempotency_key,
        ):
            raise VectorStoreError("Biometric vector verification failed.")
        samples = self.vector_store.count_person(identity.organization_id, identity.person_id) or 1
        return {
            "status": "success",
            "message": f"Successfully enrolled '{identity.display_name}'. Total samples: {samples}",
            "enrolled_name": identity.display_name,
            "samples_count": samples,
            "point_ids": point_ids,
        }

    def _evaluate_liveness(self, image: np.ndarray, bbox: List[int]) -> LivenessResult:
        self._ensure_liveness()
        if self.liveness_detector is None:
            return LivenessResult(
                status="uncertain", score=None,
                threshold=LIVENESS_LIVE_THRESHOLD,
                spoof_threshold=LIVENESS_SPOOF_THRESHOLD,
                model="MiniFASNetV2-unavailable", frames_evaluated=0,
                reason=self.liveness_load_error or "liveness_model_unavailable",
            )
        try:
            return self.liveness_detector.evaluate(image, bbox)
        except LivenessInferenceError:
            logger.exception("PAD inference failed; identity recognition is blocked.")
            return LivenessResult(
                status="uncertain", score=None,
                threshold=self.liveness_detector.live_threshold,
                spoof_threshold=self.liveness_detector.spoof_threshold,
                model=self.liveness_detector.model_id,
                frames_evaluated=0, reason="liveness_inference_failed",
            )

    def _ensure_liveness(self) -> None:
        """Initialize the single shared PAD session only for attendance traffic."""
        if getattr(self, "_liveness_initialized", False):
            return
        with self._liveness_lock:
            if self._liveness_initialized:
                return
            try:
                self.liveness_detector = LivenessDetector(providers=self._providers)
            except LivenessModelError:
                logger.exception("PAD model unavailable; attendance recognition is disabled.")
                self.liveness_load_error = "liveness_model_unavailable"
            finally:
                # Cache failure as well as success: repeated frames must not
                # repeatedly download/reload a failed model.
                self._liveness_initialized = True

    @staticmethod
    def _blocked_prediction(face: Dict[str, Any], liveness: LivenessResult) -> Dict[str, Any]:
        return {
            "bbox": face["bbox"], "name": "Unknown", "person_id": None,
            "similarity": None, "matched": False,
            "liveness": liveness.as_dict(), "liveness_event": liveness.decision_changed,
        }

    def _identify_embedding(self, organization_id: str, embedding: np.ndarray, threshold: float, department_ids=None, person_ids=None) -> tuple[str, str | None, Optional[float], bool]:
        threshold = validate_similarity_threshold(threshold)
        # Ineligible identities (archived, consent withdrawn) keep their vectors
        # until deletion, and one person may hold several templates. Search the
        # full window and check each person once, so ineligible look-alikes
        # cannot push the eligible best match out of the results.
        candidates = self.vector_store.search(
            organization_id, embedding, model_version=self.model_version, limit=RANK_SEARCH_WINDOW,
            **({"department_ids": department_ids} if department_ids is not None else {}),
            **({"person_ids": person_ids} if person_ids is not None else {}),
        )
        if not candidates:
            return "Unknown", None, 0.0, False
        candidate = None
        checked: set[str] = set()
        for item in candidates:  # sorted by score: the first eligible person is the best match
            if item.person_id in checked:
                continue
            checked.add(item.person_id)
            if self.active_identity_checker(organization_id, item.person_id):
                candidate = item
                break
        if candidate is None:
            return "Unknown", None, 0.0, False
        score = round(float(candidate.score), 4)
        if float(candidate.score) >= threshold:
            return candidate.display_name, candidate.person_id, score, True
        return "Unknown", None, score, False

    def _identify_in_roster(self, organization_id: str, embedding: np.ndarray, threshold: float,
                            roster_person_ids: list[str]) -> tuple[str, str | None, Optional[float], bool]:
        """FR-ATTEND-MATCH-001: open-set search, closed-set acceptance (see _roster_decision)."""
        return FaceRecognizer._roster_decision(self, organization_id, embedding, threshold, roster_person_ids)[:4]

    def _roster_decision(self, organization_id: str, embedding: np.ndarray, threshold: float,
                         roster_person_ids: list[str]) -> tuple[str, str | None, Optional[float], bool, Optional[str]]:
        """FR-ATTEND-MATCH-001: open-set search, closed-set acceptance.

        The face is ranked against the whole organization gallery, not only the
        roster, so a visitor or a student of another section is compared with
        their own template instead of being forced onto the nearest roster
        member. A mark needs: top identity on the roster, top >= threshold, and
        top - runner-up (any identity) >= ATTENDANCE_MIN_MARGIN.

        FR-ATTEND-MATCH-002: when the same confident rule picks a registered
        identity that is NOT on this class roster, the roster status is
        "not_in_class": the teacher learns the person is registered but not in
        this class. They are still never named or marked. Returns
        (name, person_id, similarity, matched, roster_status).
        """
        threshold = validate_similarity_threshold(threshold)
        ranked = self.rank_identities(organization_id, embedding, limit=2)
        if not ranked:
            return "Unknown", None, 0.0, False, None
        top = ranked[0]
        score = round(float(top["score"]), 4)
        runner_up = float(ranked[1]["score"]) if len(ranked) > 1 else None
        clear = runner_up is None or meets_margin(top["score"], runner_up, ATTENDANCE_MIN_MARGIN)
        confident = float(top["score"]) >= threshold and clear
        if top["person_id"] not in set(roster_person_ids):
            return "Unknown", None, score, False, (NOT_IN_CLASS if confident and top["person_id"] else None)
        if confident:
            return top["display_name"], top["person_id"], score, True, ON_ROSTER
        return "Unknown", None, score, False, None

    def recognize(
        self,
        image: np.ndarray,
        organization_id: str,
        threshold: float = DEFAULT_SIMILARITY_THRESHOLD,
        mode: str = "image",
        stream_key: Optional[str] = None,
        require_liveness: Optional[bool] = None,
        department_ids: Optional[list[str]] = None,
        person_ids: Optional[list[str]] = None,
        roster_person_ids: Optional[list[str]] = None,
    ) -> List[Dict[str, Any]]:
        if not str(organization_id or "").strip():
            raise ValueError("Organization context is required for recognition.")
        threshold = validate_similarity_threshold(threshold)
        if mode not in {"image", "video"}:
            raise ValueError("Recognition mode must be 'image' or 'video'.")
        if mode == "video" and not stream_key:
            raise ValueError("Video recognition requires an isolated stream key.")
        faces = self.detect_faces(image)
        liveness_required = mode == "video" if require_liveness is None else require_liveness
        if liveness_required and mode != "video":
            raise ValueError("Liveness may only be required for a video stream.")
        liveness: List[Optional[LivenessResult]] = [None] * len(faces)
        if liveness_required:
            observations = [self._evaluate_liveness(image, face["bbox"]) for face in faces]
            liveness = self.temporal_liveness.update(
                stream_key,
                [(face["bbox"], observation) for face, observation in zip(faces, observations)],
            )
        predictions = []
        for face, observation in zip(faces, liveness):
            if observation is not None and observation.status != "live":
                predictions.append(self._blocked_prediction(face, observation))
                continue
            aligned = align_face(image, face["landmarks"])
            if aligned is None:
                failed = observation or LivenessResult(
                    status="uncertain", score=None,
                    threshold=self.liveness_detector.live_threshold if self.liveness_detector else LIVENESS_LIVE_THRESHOLD,
                    spoof_threshold=self.liveness_detector.spoof_threshold if self.liveness_detector else LIVENESS_SPOOF_THRESHOLD,
                    model=self.liveness_detector.model_id if self.liveness_detector else "MiniFASNetV2-unavailable",
                    frames_evaluated=0, reason="face_alignment_failed",
                )
                predictions.append(self._blocked_prediction(face, failed))
                continue
            embedding = self.extract_embedding(aligned)
            roster_status = None
            if roster_person_ids is not None:
                name, person_id, similarity, matched, roster_status = self._roster_decision(
                    organization_id, embedding, threshold, roster_person_ids,
                )
            else:
                name, person_id, similarity, matched = self._identify_embedding(
                    organization_id, embedding, threshold, department_ids, person_ids,
                )
            predictions.append({
                "bbox": face["bbox"], "name": name, "person_id": person_id,
                "similarity": similarity, "matched": matched, "roster_status": roster_status,
                "liveness": observation.as_dict() if observation else None,
                "liveness_event": observation.decision_changed if observation else False,
            })
        return predictions

    def get_identities(self, organization_id: str) -> List[Dict[str, Any]]:
        return self.vector_store.list_identities(organization_id)

    def delete_identity(self, organization_id: str, person_id: str, display_name: str | None = None) -> Dict[str, Any]:
        removed = self.vector_store.delete_person(organization_id, person_id)
        if not removed:
            return {"status": "error", "message": "Identity was not found in this organization."}
        name = display_name or person_id
        return {
            "status": "success", "message": f"Deleted identity '{name}'.",
            "deleted_name": name, "removed_samples": removed,
        }

    def health_check(self) -> dict:
        return {
            "vector_store": "qdrant",
            "vector_store_ready": self.vector_store.health_check(),
            "liveness_state": (
                "ready" if self.liveness_detector is not None
                else "failed" if self.liveness_load_error
                else "not_loaded"
            ),
        }
