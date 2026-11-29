"""Which events raise an alert (SRS section 9 decisions, FR-UI-004, FR-LIVE-004).

- Attendance cameras alert only on a suspected spoof.
- Security cameras (entrance / interior / exit) alert on Unknown when the
  camera covers a restricted zone, or inside the after-hours window.
- Review never alerts; it goes to the review queue.
"""
from __future__ import annotations

from datetime import time

DEFAULT_AFTER_HOURS_START = time(22, 0)
DEFAULT_AFTER_HOURS_END = time(6, 0)


def in_window(now: time, start: time, end: time) -> bool:
    """Window membership that also handles windows crossing midnight."""
    if start == end:
        return False
    if start < end:
        return start <= now < end
    return now >= start or now < end


def should_alert(*, purpose: str, outcome: str, restricted: bool, local_time: time,
                 window_start: time = DEFAULT_AFTER_HOURS_START,
                 window_end: time = DEFAULT_AFTER_HOURS_END) -> bool:
    if outcome == "spoof_suspected":
        return True
    if purpose == "attendance":
        return False
    if outcome != "unknown":
        return False
    return restricted or in_window(local_time, window_start, window_end)
