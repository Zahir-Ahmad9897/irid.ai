"""Per-track state on the central node (SRS FR-RECOG-004, FR-DECIDE-004/005).

One person pass on one camera = one track = one event. The early crop gives a
fast first decision; later crops are fused and may upgrade or correct it as a
new revision of the same event, never as a new event.
"""
from __future__ import annotations

import threading
import time
import uuid
from dataclasses import dataclass, field

import numpy as np

from src.edge.fusion import fuse_track

TRACK_IDLE_TTL_SECONDS = 120.0
MAX_TRACKS = 5000
MAX_SAMPLES_PER_TRACK = 12
# The edge re-sends its best crop as `final` when nothing better arrived;
# identical crops give (near-)identical embeddings.
DUPLICATE_SIMILARITY = 0.9995


@dataclass
class TrackState:
    event_id: str
    revision: int = 0
    samples: list[tuple[np.ndarray, float]] = field(default_factory=list)
    liveness: list[str] = field(default_factory=list)
    outcome: str | None = None
    person_id: str | None = None
    attendance_marked: bool = False
    alerted: bool = False
    finalized: bool = False
    temp_id: str | None = None
    last_seen: float = 0.0
    # Serializes crops of one track; different tracks run in parallel.
    lock: threading.Lock = field(default_factory=threading.Lock, repr=False)

    def fused(self, best_k: int = 3) -> np.ndarray:
        return fuse_track(self.samples, best_k)


class TrackRegistry:
    """Bounded, thread-safe track table. Embeddings live only in memory."""

    def __init__(self, ttl_seconds: float = TRACK_IDLE_TTL_SECONDS, max_tracks: int = MAX_TRACKS,
                 clock=time.monotonic) -> None:
        self._ttl = ttl_seconds
        self._max = max_tracks
        self._clock = clock
        self._lock = threading.Lock()
        self._tracks: dict[tuple[str, str, str], TrackState] = {}

    def _evict(self, now: float) -> None:
        stale = [key for key, state in self._tracks.items() if now - state.last_seen > self._ttl]
        for key in stale:
            del self._tracks[key]
        while len(self._tracks) >= self._max:
            oldest = min(self._tracks, key=lambda key: self._tracks[key].last_seen)
            del self._tracks[oldest]

    def get_or_create(self, organization_id: str, camera_id: str, track_id: str) -> TrackState:
        now = self._clock()
        key = (organization_id, camera_id, track_id)
        with self._lock:
            state = self._tracks.get(key)
            if state is None:
                self._evict(now)
                state = TrackState(event_id=str(uuid.uuid4()))
                self._tracks[key] = state
            state.last_seen = now
            return state

    @staticmethod
    def add_sample(state: TrackState, embedding: np.ndarray, quality: float) -> None:
        """Caller must hold `state.lock`. A re-sent identical crop is not counted twice."""
        if any(float(np.dot(existing, embedding)) > DUPLICATE_SIMILARITY for existing, _ in state.samples):
            return
        state.samples.append((embedding, quality))
        if len(state.samples) > MAX_SAMPLES_PER_TRACK:
            state.samples.sort(key=lambda item: item[1], reverse=True)
            del state.samples[MAX_SAMPLES_PER_TRACK:]

    def __len__(self) -> int:
        return len(self._tracks)
