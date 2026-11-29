"""Per-track crop selection policy.

* `early`: the first candidate that passes the quality gate, sent immediately.
* `best`:  once the track has been visible >= best_after_s, the best candidate
           collected since the last send; repeated every best_every_s while the
           person stays.
* `final`: on track end, the best unsent candidate, or the overall best if
           everything was already sent. Nothing if no candidate ever passed.
A normal pass (shorter than best_after_s + best_every_s) yields <= 3 crops.
Candidates are opaque objects with a `.score` attribute.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any


@dataclass
class _State:
    first_seen: float
    early_sent: bool = False
    last_best_at: float | None = None
    best_unsent: Any = None
    best_overall: Any = None


class CropSelector:
    def __init__(self, best_after_s: float = 1.0, best_every_s: float = 3.0):
        self.best_after_s = best_after_s
        self.best_every_s = best_every_s
        self._tracks: dict[str, _State] = {}

    def update(self, track_id: str, first_seen: float, now: float, candidate=None) -> list[tuple[str, Any]]:
        """Call for every frame the track is matched; `candidate` is None if the face failed the gate."""
        st = self._tracks.get(track_id)
        if st is None:
            if candidate is None:
                return []
            st = self._tracks[track_id] = _State(first_seen)
        if candidate is not None:
            if st.best_overall is None or candidate.score > st.best_overall.score:
                st.best_overall = candidate
            if not st.early_sent:
                st.early_sent = True
                return [("early", candidate)]
            if st.best_unsent is None or candidate.score > st.best_unsent.score:
                st.best_unsent = candidate
        due = st.last_best_at is None or now - st.last_best_at >= self.best_every_s
        if st.best_unsent is not None and now - st.first_seen >= self.best_after_s and due:
            chosen, st.best_unsent, st.last_best_at = st.best_unsent, None, now
            return [("best", chosen)]
        return []

    def end(self, track_id: str) -> list[tuple[str, Any]]:
        st = self._tracks.pop(track_id, None)
        if st is None:
            return []
        chosen = st.best_unsent if st.best_unsent is not None else st.best_overall
        return [("final", chosen)] if chosen is not None else []
