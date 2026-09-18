"""
config.py
---------
Central configuration file containing file paths, default parameters, 
and model constants for the Face Recognition system.
"""

from pathlib import Path
from typing import Tuple
import os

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
DEFAULT_SIMILARITY_THRESHOLD: float = 0.4
TARGET_IMAGE_SIZE: Tuple[int, int] = (112, 112)
ARCFACE_MODEL_VERSION: str = os.getenv("ARCFACE_MODEL_VERSION", ONNX_INT8_FILENAME)

# SCRFD Detector Configuration
SCRFD_MODEL_NAME: str = "buffalo_l"
SCRFD_DET_SIZE: Tuple[int, int] = (640, 640)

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
LIVENESS_TEMPORAL_WINDOW: int = int(os.getenv("LIVENESS_TEMPORAL_WINDOW", "5"))
LIVENESS_TRACK_TTL_SECONDS: float = float(os.getenv("LIVENESS_TRACK_TTL_SECONDS", "3"))
LIVENESS_TRACK_IOU_THRESHOLD: float = float(os.getenv("LIVENESS_TRACK_IOU_THRESHOLD", "0.50"))
LIVENESS_MAX_STREAMS: int = int(os.getenv("LIVENESS_MAX_STREAMS", "256"))
