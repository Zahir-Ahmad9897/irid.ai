"""
config.py
---------
Central configuration file containing file paths, default parameters, 
and model constants for the Face Recognition system.
"""

from pathlib import Path
from typing import Tuple
import os
import math

# Base Project Root Directory
BASE_DIR: Path = Path(__file__).resolve().parent.parent

# Model Directories & Filenames
MODELS_DIR: Path = BASE_DIR / "models"
ONNX_FP32_FILENAME: str = "iresnet50_arcface.onnx"
ONNX_INT8_FILENAME: str = "iresnet50_arcface_int8.onnx"

ONNX_FP32_PATH: Path = MODELS_DIR / ONNX_FP32_FILENAME
ONNX_INT8_PATH: Path = MODELS_DIR / ONNX_INT8_FILENAME

# Default ONNX model path (prioritizes INT8 quantized version if available)
DEFAULT_ONNX_MODEL_PATH: Path = ONNX_INT8_PATH

# Recognition & Embedding Parameters
EMBEDDING_DIM: int = 512
MIN_SIMILARITY_THRESHOLD: float = 0.3
MAX_SIMILARITY_THRESHOLD: float = 0.8
DEFAULT_SIMILARITY_THRESHOLD: float = 0.4


# Cosine scores are floats: 0.45 - 0.40 == 0.04999999999999999. A gap equal to
# the margin must pass ("at least the margin"), independent of binary rounding.
MARGIN_TOLERANCE = 1e-9


def meets_margin(top: float, runner_up: float, margin: float) -> bool:
    """True when `top` beats `runner_up` by at least `margin` (SQA D9)."""
    return float(top) - float(runner_up) >= float(margin) - MARGIN_TOLERANCE


def validate_similarity_threshold(value: float) -> float:
    """Keep recognition decisions inside the approved operating envelope."""
    threshold = float(value)
    if not math.isfinite(threshold) or not MIN_SIMILARITY_THRESHOLD <= threshold <= MAX_SIMILARITY_THRESHOLD:
        raise ValueError(
            f"Similarity threshold must be between {MIN_SIMILARITY_THRESHOLD} "
            f"and {MAX_SIMILARITY_THRESHOLD}."
        )
    return threshold


validate_similarity_threshold(DEFAULT_SIMILARITY_THRESHOLD)
TARGET_IMAGE_SIZE: Tuple[int, int] = (112, 112)
ARCFACE_MODEL_VERSION: str = os.getenv("ARCFACE_MODEL_VERSION", ONNX_INT8_FILENAME)
# FR-RECOG-MODEL-PIN-001: the ArcFace weights are downloaded from a pinned
# revision and every file is checked against its SHA-256 before loading, as the
# liveness model is. A changed file must never load silently: it would change
# every embedding and invalidate the stored gallery.
ARCFACE_MODEL_REPO: str = "zahir9897/face-recognition-checkpoints"
ARCFACE_MODEL_REVISION: str = "eaf07ad5fe1cf77835b2ede8a360b042bf9fc2f7"
ARCFACE_MODEL_SHA256: dict[str, str] = {
    ONNX_INT8_FILENAME: "18aa5e58cba57e52ca0e0d01f6c4d0133d35988c451426c8601595d5249a8249",
    ONNX_FP32_FILENAME: "6707b572f111a5f8b2f030db14d80b3cdc60e1497f429d4fafc334b9a8c8a6d8",
}

# SCRFD Detector Configuration
SCRFD_MODEL_NAME: str = "buffalo_l"
SCRFD_DET_SIZE: Tuple[int, int] = (640, 640)
# FR-RECOG-MODEL-PIN-002: insightface downloads buffalo_l by name with no
# checksum; the detector file is verified before recognition starts.
SCRFD_DET_FILENAME: str = "det_10g.onnx"
SCRFD_DET_SHA256: str = "5838f7fe053675b1c7a08b633df49e7af5495cee0493c7dcf6697200b85b5b91"

# Presentation-attack detection. Thresholds are deployment-calibration inputs,
# not universal accuracy guarantees.
LIVENESS_MODEL_FILENAME: str = "minifasnet_v2.onnx"
LIVENESS_MODEL_PATH: Path = MODELS_DIR / LIVENESS_MODEL_FILENAME
LIVENESS_MODEL_REPO: str = "garciafido/minifasnet-v2-anti-spoofing-onnx"
LIVENESS_MODEL_REVISION: str = "d29c87568ca9b5662da803b10f217c4db20b142b"
LIVENESS_MODEL_SHA256: str = "d7b3cd9ba8a7ceb13baa8c4720902e27ca3112eff52f926c08804af6b6eecc7b"
LIVENESS_MODEL_ID: str = "MiniFASNetV2-2.7x-80x80-onnx"
LIVENESS_INPUT_SIZE: Tuple[int, int] = (80, 80)
LIVENESS_CROP_SCALE: float = 2.7
LIVENESS_LIVE_THRESHOLD: float = float(os.getenv("LIVENESS_LIVE_THRESHOLD", "0.80"))
LIVENESS_SPOOF_THRESHOLD: float = float(os.getenv("LIVENESS_SPOOF_THRESHOLD", "0.20"))
LIVENESS_TEMPORAL_MIN_FRAMES: int = int(os.getenv("LIVENESS_TEMPORAL_MIN_FRAMES", "3"))
# FR-ATTEND-MATCH-001: a classroom match must beat the runner-up identity in the
# whole organization gallery (roster or not) by this cosine margin.


def _attendance_min_margin(raw: str) -> float:
    """Fail closed at startup (SQA D10): same 0..0.3 range as an edge DecisionPolicy."""
    value = float(raw)
    if not math.isfinite(value) or not 0.0 <= value <= 0.3:
        raise ValueError("ATTENDANCE_MIN_MARGIN must be a number between 0 and 0.3.")
    return value


def _attendance_min_agreeing_frames(raw: str) -> int:
    """Fail closed at startup (SQA D10): one frame alone never marks attendance."""
    value = int(raw)
    if value < 2:
        raise ValueError("ATTENDANCE_MIN_AGREEING_FRAMES must be at least 2.")
    return value


ATTENDANCE_MIN_MARGIN: float = _attendance_min_margin(os.getenv("ATTENDANCE_MIN_MARGIN", "0.05"))
# FR-ATTEND-TRACK-016: accepted frames of the same student needed before a mark.
ATTENDANCE_MIN_AGREEING_FRAMES: int = _attendance_min_agreeing_frames(os.getenv("ATTENDANCE_MIN_AGREEING_FRAMES", "2"))
ATTENDANCE_AGREEMENT_WINDOW_SECONDS: float = float(os.getenv("ATTENDANCE_AGREEMENT_WINDOW_SECONDS", "20"))
LIVENESS_TEMPORAL_WINDOW: int = int(os.getenv("LIVENESS_TEMPORAL_WINDOW", "5"))
LIVENESS_TRACK_TTL_SECONDS: float = float(os.getenv("LIVENESS_TRACK_TTL_SECONDS", "3"))
LIVENESS_TRACK_IOU_THRESHOLD: float = float(os.getenv("LIVENESS_TRACK_IOU_THRESHOLD", "0.50"))
LIVENESS_MAX_STREAMS: int = int(os.getenv("LIVENESS_MAX_STREAMS", "256"))
