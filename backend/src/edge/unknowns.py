"""Temporary IDs for unknown people (SRS FR-DECIDE-004).

The same unknown person seen on several cameras within the link window gets
one temporary ID, so operators see one alert per person, not one per camera.
Unknown embeddings are kept in memory only and expire with the window.
"""
from __future__ import annotations

import secrets
import threading
import time
from dataclasses import dataclass

import numpy as np

LINK_WINDOW_SECONDS = 600.0
LINK_SIMILARITY = 0.45
MAX_UNKNOWNS_PER_TENANT = 2000


@dataclass
class _Unknown:
    temp_id: str
    embedding: np.ndarray
    last_seen: float


class UnknownRegistry:
    def __init__(self, window_seconds: float = LINK_WINDOW_SECONDS, link_similarity: float = LINK_SIMILARITY,
                 max_per_tenant: int = MAX_UNKNOWNS_PER_TENANT, clock=time.monotonic) -> None:
        self._window = window_seconds
        self._link = link_similarity
        self._max = max_per_tenant
        self._clock = clock
        self._lock = threading.Lock()
        self._items: dict[str, list[_Unknown]] = {}

    def resolve(self, organization_id: str, embedding: np.ndarray) -> str:
        """Return the temporary ID for this unknown face, creating one if new."""
        now = self._clock()
        vector = np.asarray(embedding, dtype=np.float32).reshape(-1)
        with self._lock:
            live = [item for item in self._items.get(organization_id, []) if now - item.last_seen <= self._window]
            best, best_score = None, -1.0
            for item in live:
                score = float(np.dot(item.embedding, vector))
                if score > best_score:
                    best, best_score = item, score
            if best is not None and best_score >= self._link:
                best.last_seen = now
                best.embedding = vector
                self._items[organization_id] = live
                return best.temp_id
            temp_id = f"U-{secrets.token_hex(3).upper()}"
            live.append(_Unknown(temp_id, vector, now))
            if len(live) > self._max:
                live.sort(key=lambda item: item.last_seen)
                del live[: len(live) - self._max]
            self._items[organization_id] = live
            return temp_id
