"""Track-level liveness vote for attendance cameras (SRS FR-LIVE-002/004/005)."""
from __future__ import annotations

from typing import Literal, Sequence

VoteResult = Literal["live", "spoof", "uncertain"]


def vote(statuses: Sequence[str], *, need: int = 2, window: int = 3) -> VoteResult:
    """A track is live only if `need` of its last `window` crops scored live.

    Spoof wins ties: two spoof results block attendance even if others were live.
    """
    if not 1 <= need <= window:
        raise ValueError("need must be between 1 and window.")
    recent = list(statuses)[-window:]
    if recent.count("spoof") >= need:
        return "spoof"
    if recent.count("live") >= need:
        return "live"
    return "uncertain"
