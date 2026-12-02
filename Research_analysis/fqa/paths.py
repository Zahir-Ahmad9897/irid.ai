"""Filesystem layout. Everything generated lives under Research_analysis/work (git-ignored)."""

from __future__ import annotations

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REPO_ROOT = ROOT.parent
WORK = Path(os.environ.get("FQA_WORK", ROOT / "work"))

MODELS = WORK / "models"          # ONNX files (downloaded, quantized, exported)
DATA = WORK / "data"              # prepared aligned faces: <name>.faces.npy + <name>.meta.npz
EMB = WORK / "embeddings"         # <model>/<dataset>.npy (raw, un-normalized)
RESULTS = WORK / "results"        # CSV/JSON tables and figures per research question

# Deployed operating point of the SSMS backend (backend/src/config.py).
DEPLOYED_THRESHOLD = 0.40
DEPLOYED_MARGIN = 0.05


def ensure_dirs() -> None:
    for path in (MODELS, DATA, EMB, RESULTS):
        path.mkdir(parents=True, exist_ok=True)


def faces_path(dataset: str) -> Path:
    return DATA / f"{dataset}.faces.npy"


def meta_path(dataset: str) -> Path:
    return DATA / f"{dataset}.meta.npz"


def emb_path(model: str, dataset: str) -> Path:
    return EMB / model / f"{dataset}.npy"


def results_dir(name: str) -> Path:
    path = RESULTS / name
    path.mkdir(parents=True, exist_ok=True)
    return path
