"""Model registry and ONNX Runtime embedding extraction.

Preprocessing reproduces backend/src/recognizer.py exactly for the SSMS models:
BGR -> RGB, (x - 127.5) / 128.0, NCHW float32. InsightFace reference models use
(x - 127.5) / 127.5, which is what insightface's ArcFaceONNX applies to them.
"""

from __future__ import annotations

import json
import os
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Optional

import numpy as np

from . import paths

REGISTRY_FILE = paths.MODELS / "registry.json"
INSIGHTFACE_HOME = Path(os.path.expanduser("~")) / ".insightface" / "models"
HF_CACHE = Path(os.environ.get("HF_HUB_CACHE", Path(os.path.expanduser("~")) / ".cache" / "huggingface" / "hub")) \
    / "models--zahir9897--face-recognition-checkpoints"


@dataclass
class ModelSpec:
    name: str
    path: str                 # absolute or relative to paths.MODELS
    mean: float = 127.5
    std: float = 128.0
    precision: str = "fp32"   # fp32 | int8_dynamic | int8_static
    parent: Optional[str] = None   # FP32 model a quantized model was derived from
    notes: str = ""

    def resolved(self) -> Path:
        path = Path(self.path)
        if path.is_absolute():
            return path
        local = paths.MODELS / path
        if local.is_file():
            return local
        # Fall back to the Hugging Face cache used by the backend (no second copy).
        cached = sorted((HF_CACHE / "snapshots").glob(f"*/{path.name}"))
        return cached[-1] if cached else local


DEFAULTS = [
    ModelSpec("ours_fp32", "iresnet50_arcface.onnx", 127.5, 128.0, "fp32",
              notes="SSMS iResNet50 ArcFace, FP32 export"),
    ModelSpec("ours_int8_dyn", "iresnet50_arcface_int8.onnx", 127.5, 128.0, "int8_dynamic", "ours_fp32",
              notes="Deployed SSMS model: dynamic quantization, only the FC layer is integer"),
    ModelSpec("ref_r50_fp32", str(INSIGHTFACE_HOME / "buffalo_l" / "w600k_r50.onnx"), 127.5, 127.5, "fp32",
              notes="InsightFace iResNet50 trained on WebFace600K (non-commercial research licence)"),
    ModelSpec("ref_mbf_fp32", str(INSIGHTFACE_HOME / "buffalo_s" / "w600k_mbf.onnx"), 127.5, 127.5, "fp32",
              notes="InsightFace MobileFaceNet trained on WebFace600K: natively small edge baseline"),
]


def load_registry() -> dict[str, ModelSpec]:
    registry = {spec.name: spec for spec in DEFAULTS}
    if REGISTRY_FILE.exists():
        for item in json.loads(REGISTRY_FILE.read_text()):
            registry[item["name"]] = ModelSpec(**item)
    return registry


def register(spec: ModelSpec) -> None:
    paths.ensure_dirs()
    custom = [] if not REGISTRY_FILE.exists() else json.loads(REGISTRY_FILE.read_text())
    custom = [item for item in custom if item["name"] != spec.name] + [asdict(spec)]
    REGISTRY_FILE.write_text(json.dumps(custom, indent=2))


def get(name: str) -> ModelSpec:
    registry = load_registry()
    if name not in registry:
        raise KeyError(f"Unknown model '{name}'. Known: {sorted(registry)}")
    return registry[name]


def make_session(model_path: Path, provider: str = "cpu", threads: int = 0):
    import onnxruntime as ort

    options = ort.SessionOptions()
    options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    if threads:
        options.intra_op_num_threads = threads
        options.inter_op_num_threads = 1
    providers = ["CUDAExecutionProvider", "CPUExecutionProvider"] if provider == "cuda" else ["CPUExecutionProvider"]
    session = ort.InferenceSession(str(model_path), options, providers=providers)
    if provider == "cuda" and "CUDAExecutionProvider" not in session.get_providers():
        raise RuntimeError("CUDA was requested but ONNX Runtime fell back to CPU.")
    return session


def preprocess(faces_bgr: np.ndarray, mean: float, std: float) -> np.ndarray:
    """(N,112,112,3) uint8 BGR -> (N,3,112,112) float32, matching the backend."""
    rgb = faces_bgr[..., ::-1]
    tensor = np.transpose(rgb, (0, 3, 1, 2)).astype(np.float32)
    return np.ascontiguousarray((tensor - mean) / std)


class Embedder:
    def __init__(self, spec: ModelSpec, provider: str = "cpu", threads: int = 0) -> None:
        path = spec.resolved()
        if not path.is_file():
            raise FileNotFoundError(f"Model file for '{spec.name}' not found: {path}")
        self.spec = spec
        self.session = make_session(path, provider, threads)
        self.input_name = self.session.get_inputs()[0].name
        batch_dim = self.session.get_inputs()[0].shape[0]
        self.fixed_batch = batch_dim if isinstance(batch_dim, int) else None

    def __call__(self, faces_bgr: np.ndarray) -> np.ndarray:
        tensor = preprocess(faces_bgr, self.spec.mean, self.spec.std)
        if self.fixed_batch == 1 and len(tensor) > 1:
            return np.concatenate([self.session.run(None, {self.input_name: t[None]})[0] for t in tensor])
        return np.asarray(self.session.run(None, {self.input_name: tensor})[0], dtype=np.float32)


def l2n(x: np.ndarray) -> np.ndarray:
    x = np.asarray(x, dtype=np.float32)
    return x / np.maximum(np.linalg.norm(x, axis=-1, keepdims=True), 1e-12)
