"""Greedy IoU tracker.

Each detection is matched to at most one live track, highest IoU first, if
IoU >= `iou_threshold`. Unmatched detections start new tracks. A track ends
once it has gone `lost_seconds` without a match. Track IDs are
`<boot_epoch>-<n>`: unique per camera per boot and valid for the crop.v1
track_id pattern [A-Za-z0-9_.:-]{1,64}.
"""
from __future__ import annotations

import time
from dataclasses import dataclass

import numpy as np


@dataclass
class Track:
    track_id: str
    box: np.ndarray
    first_seen: float
    last_seen: float
    hits: int = 1


def iou_matrix(a, b) -> np.ndarray:
    a = np.asarray(a, dtype=np.float64).reshape(-1, 4)
    b = np.asarray(b, dtype=np.float64).reshape(-1, 4)
    x1 = np.maximum(a[:, None, 0], b[None, :, 0])
    y1 = np.maximum(a[:, None, 1], b[None, :, 1])
    x2 = np.minimum(a[:, None, 2], b[None, :, 2])
    y2 = np.minimum(a[:, None, 3], b[None, :, 3])
    inter = np.clip(x2 - x1, 0, None) * np.clip(y2 - y1, 0, None)
    area_a = np.clip(a[:, 2] - a[:, 0], 0, None) * np.clip(a[:, 3] - a[:, 1], 0, None)
    area_b = np.clip(b[:, 2] - b[:, 0], 0, None) * np.clip(b[:, 3] - b[:, 1], 0, None)
    union = area_a[:, None] + area_b[None, :] - inter
    return np.where(union > 0, inter / np.maximum(union, 1e-9), 0.0)


class IoUTracker:
    def __init__(self, iou_threshold: float = 0.3, lost_seconds: float = 1.0, boot_epoch: int | None = None):
        self.iou_threshold = iou_threshold
        self.lost_seconds = lost_seconds
        self._prefix = str(int(time.time() if boot_epoch is None else boot_epoch))
        self._next = 0
        self._tracks: list[Track] = []

    @property
    def active(self) -> list[Track]:
        return list(self._tracks)

    def update(self, detections, now: float):
        """Return (matched [(track, detection)], ended [track])."""
        ended = [t for t in self._tracks if now - t.last_seen > self.lost_seconds]
        self._tracks = [t for t in self._tracks if now - t.last_seen <= self.lost_seconds]
        matched = []
        used_t: set[int] = set()
        used_d: set[int] = set()
        if self._tracks and detections:
            ious = iou_matrix([t.box for t in self._tracks], [d.box for d in detections])
            pairs = sorted(((ious[i, j], i, j) for i in range(ious.shape[0]) for j in range(ious.shape[1])
                            if ious[i, j] >= self.iou_threshold), reverse=True)
            for _, i, j in pairs:
                if i in used_t or j in used_d:
                    continue
                used_t.add(i)
                used_d.add(j)
                track = self._tracks[i]
                track.box = np.asarray(detections[j].box, dtype=np.float32)
                track.last_seen = now
                track.hits += 1
                matched.append((track, detections[j]))
        for j, det in enumerate(detections):
            if j not in used_d:
                self._next += 1
                track = Track(f"{self._prefix}-{self._next}", np.asarray(det.box, dtype=np.float32), now, now)
                self._tracks.append(track)
                matched.append((track, det))
        return matched, ended

    def flush(self) -> list[Track]:
        ended, self._tracks = self._tracks, []
        return ended
