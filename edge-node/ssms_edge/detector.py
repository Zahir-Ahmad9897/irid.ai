"""SCRFD face detector on onnxruntime (no insightface dependency).

Compatible with InsightFace `det_500m.onnx`, `det_2.5g.onnx`, `det_10g.onnx`:
9 outputs = {scores (N,1), bbox distances (N,4), kps distances (N,10)} for
strides 8/16/32, 2 anchors per feature-map location, optionally with a leading
batch dimension. Outputs are grouped by last dimension and ordered by row count,
so the decode does not depend on the exporter's output order.

Preprocessing matches InsightFace: aspect-preserving resize into the top-left
of a zero canvas, (x - 127.5) / 128, BGR->RGB, NCHW.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np

log = logging.getLogger(__name__)

STRIDES = (8, 16, 32)
NUM_ANCHORS = 2


@dataclass
class Detection:
    box: np.ndarray    # (4,) float32 x1, y1, x2, y2 in frame pixels
    score: float
    kps: np.ndarray    # (5, 2) float32: left eye, right eye, nose, left mouth, right mouth

    def offset(self, dx: float, dy: float) -> "Detection":
        d = np.array([dx, dy], dtype=np.float32)
        return Detection(self.box + np.tile(d, 2), self.score, self.kps + d)


def preprocess(image: np.ndarray, input_size: tuple[int, int]) -> tuple[np.ndarray, tuple[float, float]]:
    """Return (NCHW float32 blob, (scale_x, scale_y)) for input_size=(width, height)."""
    in_w, in_h = input_size
    h, w = image.shape[:2]
    scale = min(in_w / w, in_h / h)
    new_w, new_h = max(1, min(in_w, int(round(w * scale)))), max(1, min(in_h, int(round(h * scale))))
    canvas = np.zeros((in_h, in_w, 3), dtype=np.uint8)
    canvas[:new_h, :new_w] = cv2.resize(image, (new_w, new_h))
    blob = cv2.dnn.blobFromImage(canvas, 1.0 / 128, (in_w, in_h), (127.5, 127.5, 127.5), swapRB=True)
    return blob, (new_w / w, new_h / h)


_CENTERS: dict[tuple[int, int, int], np.ndarray] = {}


def anchor_centers(fh: int, fw: int, stride: int) -> np.ndarray:
    key = (fh, fw, stride)
    if key not in _CENTERS:
        ys, xs = np.mgrid[:fh, :fw]
        centers = (np.stack([xs, ys], axis=-1).astype(np.float32) * stride).reshape(-1, 2)
        _CENTERS[key] = np.repeat(centers, NUM_ANCHORS, axis=0)  # anchors of a cell are adjacent
    return _CENTERS[key]


def _group_outputs(outputs) -> tuple[list, list, list]:
    groups: dict[int, list[np.ndarray]] = {1: [], 4: [], 10: []}
    for out in outputs:
        arr = np.asarray(out, dtype=np.float32)
        if arr.ndim == 3:
            arr = arr[0]
        elif arr.ndim == 1:
            arr = arr.reshape(-1, 1)
        if arr.shape[-1] not in groups:
            raise ValueError(f"unexpected SCRFD output shape {arr.shape}")
        groups[arr.shape[-1]].append(arr)
    scores, boxes, kps = (sorted(groups[k], key=lambda a: -a.shape[0]) for k in (1, 4, 10))
    if len(scores) != len(STRIDES) or len(boxes) != len(STRIDES) or len(kps) not in (0, len(STRIDES)):
        raise ValueError("SCRFD model must expose scores/bbox(/kps) for strides 8, 16, 32")
    return scores, boxes, kps


def nms(boxes: np.ndarray, scores: np.ndarray, threshold: float) -> list[int]:
    x1, y1, x2, y2 = boxes.T
    areas = np.maximum(x2 - x1, 0) * np.maximum(y2 - y1, 0)
    order = scores.argsort()[::-1]
    keep: list[int] = []
    while order.size:
        i = int(order[0])
        keep.append(i)
        rest = order[1:]
        w = np.maximum(0.0, np.minimum(x2[i], x2[rest]) - np.maximum(x1[i], x1[rest]))
        h = np.maximum(0.0, np.minimum(y2[i], y2[rest]) - np.maximum(y1[i], y1[rest]))
        inter = w * h
        iou = inter / np.maximum(areas[i] + areas[rest] - inter, 1e-9)
        order = rest[iou <= threshold]
    return keep


def decode_scrfd(outputs, input_size: tuple[int, int], scale: tuple[float, float] = (1.0, 1.0),
                 score_threshold: float = 0.5, nms_threshold: float = 0.4,
                 max_faces: int = 50) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Pure SCRFD postprocess. Returns boxes (N,4), scores (N,), kps (N,5,2) in original-image coords."""
    in_w, in_h = input_size
    scores_l, boxes_l, kps_l = _group_outputs(outputs)
    all_s, all_b, all_k = [], [], []
    for idx, stride in enumerate(STRIDES):
        centers = anchor_centers(in_h // stride, in_w // stride, stride)
        s = scores_l[idx].reshape(-1)
        if s.shape[0] != centers.shape[0]:
            raise ValueError(f"stride {stride}: {s.shape[0]} scores for {centers.shape[0]} anchors; input size mismatch")
        keep = np.where(s >= score_threshold)[0]
        c = centers[keep]
        d = boxes_l[idx][keep] * stride
        all_s.append(s[keep])
        all_b.append(np.stack([c[:, 0] - d[:, 0], c[:, 1] - d[:, 1], c[:, 0] + d[:, 2], c[:, 1] + d[:, 3]], axis=1))
        if kps_l:
            k = kps_l[idx][keep].reshape(-1, 5, 2) * stride
            all_k.append(k + c[:, None, :])
    scores = np.concatenate(all_s).astype(np.float32)
    boxes = np.concatenate(all_b).astype(np.float32).reshape(-1, 4)
    kps = np.concatenate(all_k).astype(np.float32) if kps_l else np.zeros((len(scores), 5, 2), np.float32)
    sx, sy = scale
    boxes = boxes / np.array([sx, sy, sx, sy], dtype=np.float32)
    kps = kps / np.array([sx, sy], dtype=np.float32)
    if scores.size == 0:
        return boxes, scores, kps
    keep = nms(boxes, scores, nms_threshold)[:max_faces]
    return boxes[keep], scores[keep], kps[keep]


class SCRFDDetector:
    def __init__(self, model_path: str, input_size=(640, 640), providers=None,
                 score_threshold: float = 0.5, nms_threshold: float = 0.4, trt_cache_dir: str | None = None):
        import onnxruntime as ort

        if not Path(model_path).is_file():
            raise FileNotFoundError(f"detector model not found: {model_path}")
        self.input_size = (int(input_size[0]), int(input_size[1]))
        self.score_threshold = score_threshold
        self.nms_threshold = nms_threshold
        available = set(ort.get_available_providers())
        wanted = [p for p in (providers or ["CPUExecutionProvider"]) if p in available] or ["CPUExecutionProvider"]

        probe = ort.InferenceSession(model_path, providers=["CPUExecutionProvider"])
        inp = probe.get_inputs()[0]
        dims = inp.shape
        if isinstance(dims[2], int) and isinstance(dims[3], int):
            if (dims[3], dims[2]) != self.input_size:
                log.warning("model has fixed input %sx%s; overriding configured size", dims[3], dims[2])
            self.input_size = (dims[3], dims[2])
            dynamic = False
        else:
            dynamic = True

        provider_list = []
        for p in wanted:
            if p == "TensorrtExecutionProvider":
                opts = {"trt_fp16_enable": True}
                if trt_cache_dir:
                    Path(trt_cache_dir).mkdir(parents=True, exist_ok=True)
                    opts.update(trt_engine_cache_enable=True, trt_engine_cache_path=trt_cache_dir)
                if dynamic:  # pin a single optimisation profile to the configured size
                    shape = f"{inp.name}:1x3x{self.input_size[1]}x{self.input_size[0]}"
                    opts.update(trt_profile_min_shapes=shape, trt_profile_opt_shapes=shape, trt_profile_max_shapes=shape)
                provider_list.append((p, opts))
            else:
                provider_list.append(p)
        self.session = probe if wanted == ["CPUExecutionProvider"] else ort.InferenceSession(model_path, providers=provider_list)
        self.input_name = inp.name
        self.output_names = [o.name for o in self.session.get_outputs()]
        log.info("SCRFD loaded: input %sx%s, providers %s", *self.input_size, self.session.get_providers())

    def detect(self, image: np.ndarray) -> list[Detection]:
        blob, scale = preprocess(image, self.input_size)
        outputs = self.session.run(self.output_names, {self.input_name: blob})
        boxes, scores, kps = decode_scrfd(outputs, self.input_size, scale, self.score_threshold, self.nms_threshold)
        h, w = image.shape[:2]
        boxes[:, [0, 2]] = boxes[:, [0, 2]].clip(0, w)
        boxes[:, [1, 3]] = boxes[:, [1, 3]].clip(0, h)
        return [Detection(b, float(s), k) for b, s, k in zip(boxes, scores, kps)]

    def warmup(self) -> None:
        self.detect(np.zeros((self.input_size[1], self.input_size[0], 3), dtype=np.uint8))
