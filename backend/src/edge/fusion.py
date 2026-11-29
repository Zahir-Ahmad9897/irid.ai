"""Embedding fusion that improves accuracy without retraining (SRS FR-RECOG-002/004)."""
from __future__ import annotations

from typing import Callable, Sequence

import numpy as np


def l2_normalize(vector: np.ndarray) -> np.ndarray:
    vector = np.asarray(vector, dtype=np.float32).reshape(-1)
    norm = float(np.linalg.norm(vector))
    if not np.isfinite(norm) or norm <= 0.0:
        raise ValueError("Embedding norm must be positive and finite.")
    return vector / norm


def flip_fused_embedding(raw_embed: Callable[[np.ndarray], np.ndarray], aligned_bgr: np.ndarray,
                         *, enabled: bool = True) -> tuple[np.ndarray, float]:
    """Return (normalized embedding, quality norm).

    The quality value is the norm of the unnormalized, unflipped embedding;
    for margin-trained face models a low norm tracks a poor-quality face.
    """
    raw = np.asarray(raw_embed(aligned_bgr), dtype=np.float32).reshape(-1)
    quality = float(np.linalg.norm(raw))
    if enabled:
        flipped = np.asarray(raw_embed(np.ascontiguousarray(aligned_bgr[:, ::-1])), dtype=np.float32).reshape(-1)
        return l2_normalize(raw + flipped), quality
    return l2_normalize(raw), quality


def fuse_track(samples: Sequence[tuple[np.ndarray, float]], best_k: int = 3) -> np.ndarray:
    """Average the best-k (by quality) normalized embeddings of one track."""
    if not samples:
        raise ValueError("A track needs at least one embedding to fuse.")
    if best_k < 1:
        raise ValueError("best_k must be at least 1.")
    ranked = sorted(samples, key=lambda item: item[1], reverse=True)[:best_k]
    return l2_normalize(np.sum([l2_normalize(vec) for vec, _ in ranked], axis=0))
