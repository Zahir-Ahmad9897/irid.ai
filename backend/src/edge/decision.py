"""Open-set Known / Unknown / Review decision (SRS FR-DECIDE-001..003).

INV-RECOG-001: an identity is returned only when the acceptance rule holds:
    top1 >= t_high  AND  top1 - top2 >= margin
Scores are cosine similarities, not probabilities.
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from enum import Enum

from src.config import meets_margin, validate_similarity_threshold


class Outcome(str, Enum):
    KNOWN = "known"
    UNKNOWN = "unknown"
    REVIEW = "review"
    SPOOF_SUSPECTED = "spoof_suspected"


@dataclass(frozen=True)
class DecisionPolicy:
    t_high: float = 0.40
    t_low: float = 0.28
    margin: float = 0.05

    def __post_init__(self) -> None:
        validate_similarity_threshold(self.t_high)
        for name in ("t_low", "margin"):
            value = getattr(self, name)
            if not math.isfinite(value):
                raise ValueError(f"{name} must be finite.")
        if not 0.0 <= self.t_low < self.t_high:
            raise ValueError("t_low must satisfy 0 <= t_low < t_high.")
        if not 0.0 <= self.margin <= 0.3:
            raise ValueError("margin must be between 0 and 0.3.")


@dataclass(frozen=True)
class Candidate:
    person_id: str
    display_name: str
    score: float


@dataclass(frozen=True)
class Decision:
    outcome: Outcome
    person_id: str | None
    display_name: str | None
    similarity: float | None
    margin: float | None


def decide(policy: DecisionPolicy, top1: Candidate | None, top2: Candidate | None) -> Decision:
    """Apply the two-threshold rule with a top-1/top-2 margin check."""
    if top1 is None:
        return Decision(Outcome.UNKNOWN, None, None, None, None)
    if top2 is not None and top2.person_id == top1.person_id:
        raise ValueError("top2 must be a different identity than top1.")
    s1 = float(top1.score)
    if not math.isfinite(s1):
        raise ValueError("Similarity must be finite.")
    s2 = float(top2.score) if top2 is not None else -1.0
    gap = round(s1 - s2, 4) if top2 is not None else None
    score = round(s1, 4)
    if s1 >= policy.t_high and (top2 is None or meets_margin(s1, s2, policy.margin)):
        return Decision(Outcome.KNOWN, top1.person_id, top1.display_name, score, gap)
    if s1 < policy.t_low:
        return Decision(Outcome.UNKNOWN, None, None, score, gap)
    # Between the thresholds, or a look-alike too close to the runner-up.
    return Decision(Outcome.REVIEW, None, None, score, gap)


def select_policy(day: DecisionPolicy, night: DecisionPolicy | None, night_mode: bool) -> DecisionPolicy:
    """Night (IR) frames use their own calibrated profile when one exists."""
    return night if night_mode and night is not None else day
