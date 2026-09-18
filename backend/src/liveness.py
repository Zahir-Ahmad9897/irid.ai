"""MiniFASNetV2 ONNX presentation-attack detection and temporal aggregation."""

from __future__ import annotations

import hashlib
import logging
import math
import threading
import time
from collections import deque
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Callable, Iterable, Literal, Optional, Sequence

import cv2
import numpy as np
import onnxruntime as ort
from huggingface_hub import hf_hub_download

from src.config import (
    LIVENESS_CROP_SCALE,
    LIVENESS_INPUT_SIZE,
    LIVENESS_LIVE_THRESHOLD,
    LIVENESS_MAX_STREAMS,
    LIVENESS_MODEL_FILENAME,
    LIVENESS_MODEL_ID,
    LIVENESS_MODEL_PATH,
    LIVENESS_MODEL_REPO,
    LIVENESS_MODEL_REVISION,
    LIVENESS_MODEL_SHA256,
    LIVENESS_SPOOF_THRESHOLD,
    LIVENESS_TEMPORAL_MIN_FRAMES,
    LIVENESS_TEMPORAL_WINDOW,
    LIVENESS_TRACK_IOU_THRESHOLD,
    LIVENESS_TRACK_TTL_SECONDS,
)

logger = logging.getLogger(__name__)

LivenessStatus = Literal["live", "spoof", "uncertain"]
BBox = tuple[int, int, int, int]


class LivenessError(RuntimeError):
    """Base class for fail-closed PAD errors."""


class LivenessModelError(LivenessError):
    """Raised when the pinned model cannot be verified or loaded."""


class LivenessInferenceError(LivenessError):
    """Raised when crop preparation or inference cannot safely complete."""


@dataclass(frozen=True)
class LivenessResult:
    status: LivenessStatus
    score: Optional[float]
    threshold: float
    spoof_threshold: float
    model: str
    frames_evaluated: int
    reason: Optional[str] = None
    decision_changed: bool = True

    def as_dict(self) -> dict:
        return {
            "status": self.status,
            "score": self.score,
            "threshold": self.threshold,
            "spoof_threshold": self.spoof_threshold,
            "model": self.model,
            "frames_evaluated": self.frames_evaluated,
            "reason": self.reason,
        }


def classify_score(score: float, spoof_threshold: float, live_threshold: float) -> LivenessStatus:
    if not 0.0 <= spoof_threshold < live_threshold <= 1.0:
        raise ValueError("Liveness thresholds must satisfy 0 <= spoof < live <= 1.")
    if not math.isfinite(score):
        raise LivenessInferenceError("PAD returned a non-finite score.")
    if score >= live_threshold:
        return "live"
    if score <= spoof_threshold:
        return "spoof"
    return "uncertain"


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as model_file:
        for chunk in iter(lambda: model_file.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


class LivenessDetector:
    """One reusable CPU ONNX session with the upstream MiniFASNetV2 preprocessing."""

    def __init__(
        self,
        model_path: Path | str = LIVENESS_MODEL_PATH,
        live_threshold: float = LIVENESS_LIVE_THRESHOLD,
        spoof_threshold: float = LIVENESS_SPOOF_THRESHOLD,
        providers: Optional[list[str]] = None,
        session_factory: Callable[..., object] = ort.InferenceSession,
    ) -> None:
        classify_score(0.5, spoof_threshold, live_threshold)
        self.live_threshold = live_threshold
        self.spoof_threshold = spoof_threshold
        self.model_id = LIVENESS_MODEL_ID
        self.model_path = self._resolve_model(Path(model_path))
        self._verify_checksum(self.model_path)

        options = ort.SessionOptions()
        options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        options.intra_op_num_threads = 1
        options.inter_op_num_threads = 1
        try:
            self.session = session_factory(
                str(self.model_path), options, providers=providers or ["CPUExecutionProvider"]
            )
            self.input_name = self.session.get_inputs()[0].name
            self._validate_io()
        except Exception as exc:
            raise LivenessModelError("The liveness model could not be loaded safely.") from exc
        self._inference_lock = threading.Lock()

    @staticmethod
    def _resolve_model(requested_path: Path) -> Path:
        if requested_path.is_file():
            return requested_path
        try:
            downloaded = hf_hub_download(
                repo_id=LIVENESS_MODEL_REPO,
                filename=LIVENESS_MODEL_FILENAME,
                revision=LIVENESS_MODEL_REVISION,
            )
            return Path(downloaded)
        except Exception as exc:
            raise LivenessModelError(
                "The required liveness model is unavailable; recognition remains disabled."
            ) from exc

    @staticmethod
    def _verify_checksum(model_path: Path) -> None:
        if _sha256(model_path) != LIVENESS_MODEL_SHA256:
            raise LivenessModelError("The liveness model checksum does not match the pinned artifact.")

    def _validate_io(self) -> None:
        inputs = self.session.get_inputs()
        outputs = self.session.get_outputs()
        if len(inputs) != 1 or len(outputs) != 1:
            raise LivenessModelError("Unexpected liveness model input/output count.")
        input_shape = inputs[0].shape
        output_shape = outputs[0].shape
        if list(input_shape[-3:]) != [3, 80, 80] or output_shape[-1] != 3:
            raise LivenessModelError("Unexpected liveness model tensor shape.")
        if inputs[0].type != "tensor(float)":
            raise LivenessModelError("Unexpected liveness model input type.")

    @staticmethod
    def _expanded_crop(image: np.ndarray, bbox: Sequence[int]) -> np.ndarray:
        if image is None or image.ndim != 3 or image.shape[2] != 3:
            raise LivenessInferenceError("PAD requires a BGR image.")
        if len(bbox) != 4:
            raise LivenessInferenceError("PAD requires a four-coordinate face box.")

        src_h, src_w = image.shape[:2]
        x1, y1, x2, y2 = (int(value) for value in bbox)
        x1, y1 = max(0, x1), max(0, y1)
        x2, y2 = min(src_w - 1, x2), min(src_h - 1, y2)
        box_w, box_h = x2 - x1 + 1, y2 - y1 + 1
        if box_w < 2 or box_h < 2:
            raise LivenessInferenceError("The detected face crop is invalid.")

        # Matches Minivision's CropImage._get_new_box boundary-shift behavior.
        scale = min((src_h - 1) / box_h, (src_w - 1) / box_w, LIVENESS_CROP_SCALE)
        new_width, new_height = box_w * scale, box_h * scale
        center_x, center_y = x1 + box_w / 2, y1 + box_h / 2
        left, top = center_x - new_width / 2, center_y - new_height / 2
        right, bottom = center_x + new_width / 2, center_y + new_height / 2
        if left < 0:
            right -= left
            left = 0
        if top < 0:
            bottom -= top
            top = 0
        if right > src_w - 1:
            left -= right - src_w + 1
            right = src_w - 1
        if bottom > src_h - 1:
            top -= bottom - src_h + 1
            bottom = src_h - 1

        left, top = max(0, int(left)), max(0, int(top))
        right, bottom = min(src_w - 1, int(right)), min(src_h - 1, int(bottom))
        crop = image[top : bottom + 1, left : right + 1]
        if crop.size == 0:
            raise LivenessInferenceError("The detected face crop is empty.")
        return crop

    @classmethod
    def preprocess(cls, image: np.ndarray, bbox: Sequence[int]) -> np.ndarray:
        crop = cls._expanded_crop(image, bbox)
        resized = cv2.resize(crop, LIVENESS_INPUT_SIZE, interpolation=cv2.INTER_LINEAR)
        # Upstream inference uses OpenCV BGR, float32 0-255, NCHW; no normalization.
        tensor = np.transpose(resized.astype(np.float32), (2, 0, 1))[None, ...]
        return np.ascontiguousarray(tensor)

    @staticmethod
    def _softmax(logits: np.ndarray) -> np.ndarray:
        values = np.asarray(logits, dtype=np.float64).reshape(-1)
        if values.size != 3 or not np.all(np.isfinite(values)):
            raise LivenessInferenceError("PAD returned an invalid class vector.")
        exp = np.exp(values - np.max(values))
        return exp / exp.sum()

    def evaluate(self, image: np.ndarray, bbox: Sequence[int]) -> LivenessResult:
        try:
            tensor = self.preprocess(image, bbox)
            with self._inference_lock:
                logits = self.session.run(None, {self.input_name: tensor})[0]
            score = float(self._softmax(logits)[1])
            status = classify_score(score, self.spoof_threshold, self.live_threshold)
            return LivenessResult(
                status=status,
                score=round(score, 6),
                threshold=self.live_threshold,
                spoof_threshold=self.spoof_threshold,
                model=self.model_id,
                frames_evaluated=1,
                reason="score_in_uncertain_band" if status == "uncertain" else None,
            )
        except LivenessInferenceError:
            raise
        except Exception as exc:
            raise LivenessInferenceError("Liveness inference failed.") from exc


@dataclass
class _Track:
    bbox: BBox
    scores: deque[float]
    last_seen: float
    last_decision: Optional[LivenessStatus] = None


@dataclass
class _Stream:
    tracks: list[_Track] = field(default_factory=list)
    last_seen: float = 0.0


class TemporalLivenessAggregator:
    """Bounded, short-lived score windows associated by face-box IoU."""

    def __init__(
        self,
        live_threshold: float = LIVENESS_LIVE_THRESHOLD,
        spoof_threshold: float = LIVENESS_SPOOF_THRESHOLD,
        min_frames: int = LIVENESS_TEMPORAL_MIN_FRAMES,
        window_size: int = LIVENESS_TEMPORAL_WINDOW,
        track_ttl: float = LIVENESS_TRACK_TTL_SECONDS,
        iou_threshold: float = LIVENESS_TRACK_IOU_THRESHOLD,
        max_streams: int = LIVENESS_MAX_STREAMS,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        classify_score(0.5, spoof_threshold, live_threshold)
        if not 1 <= min_frames <= window_size:
            raise ValueError("Temporal min_frames must be within the window size.")
        if track_ttl <= 0 or not 0 <= iou_threshold <= 1 or max_streams < 1:
            raise ValueError("Invalid temporal liveness configuration.")
        self.live_threshold = live_threshold
        self.spoof_threshold = spoof_threshold
        self.min_frames = min_frames
        self.window_size = window_size
        self.track_ttl = track_ttl
        self.iou_threshold = iou_threshold
        self.max_streams = max_streams
        self.clock = clock
        self._streams: dict[str, _Stream] = {}
        self._lock = threading.Lock()

    @staticmethod
    def _iou(first: BBox, second: BBox) -> float:
        left, top = max(first[0], second[0]), max(first[1], second[1])
        right, bottom = min(first[2], second[2]), min(first[3], second[3])
        intersection = max(0, right - left) * max(0, bottom - top)
        first_area = max(0, first[2] - first[0]) * max(0, first[3] - first[1])
        second_area = max(0, second[2] - second[0]) * max(0, second[3] - second[1])
        union = first_area + second_area - intersection
        return intersection / union if union else 0.0

    def _aggregate(self, scores: Iterable[float], model: str) -> LivenessResult:
        values = list(scores)
        median = float(np.median(values))
        reason = None
        if len(values) < self.min_frames:
            status: LivenessStatus = "uncertain"
            reason = "insufficient_temporal_evidence"
        else:
            quorum = math.ceil(len(values) * 2 / 3)
            live_votes = sum(score >= self.live_threshold for score in values)
            spoof_votes = sum(score <= self.spoof_threshold for score in values)
            if median >= self.live_threshold and live_votes >= quorum:
                status = "live"
            elif median <= self.spoof_threshold and spoof_votes >= quorum:
                status = "spoof"
            else:
                status = "uncertain"
                reason = "inconsistent_temporal_evidence"
        return LivenessResult(
            status=status,
            score=round(median, 6),
            threshold=self.live_threshold,
            spoof_threshold=self.spoof_threshold,
            model=model,
            frames_evaluated=len(values),
            reason=reason,
        )

    def update(
        self, stream_key: str, observations: Sequence[tuple[Sequence[int], LivenessResult]]
    ) -> list[LivenessResult]:
        now = self.clock()
        with self._lock:
            expired = [key for key, stream in self._streams.items() if now - stream.last_seen > self.track_ttl]
            for key in expired:
                del self._streams[key]
            if stream_key not in self._streams and len(self._streams) >= self.max_streams:
                oldest = min(self._streams, key=lambda key: self._streams[key].last_seen)
                del self._streams[oldest]

            stream = self._streams.setdefault(stream_key, _Stream(last_seen=now))
            stream.last_seen = now
            stream.tracks = [track for track in stream.tracks if now - track.last_seen <= self.track_ttl]
            unmatched = set(range(len(stream.tracks)))
            results: list[LivenessResult] = []

            for raw_bbox, observation in observations:
                bbox: BBox = tuple(int(value) for value in raw_bbox)  # type: ignore[assignment]
                candidates = [
                    (self._iou(bbox, stream.tracks[index].bbox), index) for index in unmatched
                ]
                best_iou, best_index = max(candidates, default=(0.0, -1))
                if best_iou >= self.iou_threshold:
                    track = stream.tracks[best_index]
                    unmatched.remove(best_index)
                    track.bbox = bbox
                    track.last_seen = now
                else:
                    track = _Track(bbox=bbox, scores=deque(maxlen=self.window_size), last_seen=now)
                    stream.tracks.append(track)
                if observation.score is None:
                    track.scores.clear()
                    results.append(observation)
                    continue
                track.scores.append(observation.score)
                aggregated = self._aggregate(track.scores, observation.model)
                enough_evidence = len(track.scores) >= self.min_frames
                changed = enough_evidence and aggregated.status != track.last_decision
                if enough_evidence:
                    track.last_decision = aggregated.status
                results.append(replace(aggregated, decision_changed=changed))

            return results
