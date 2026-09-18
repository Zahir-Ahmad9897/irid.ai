"""Attendance lifecycle rules independent from HTTP and persistence adapters."""

from dataclasses import dataclass
from datetime import datetime
from enum import Enum


class SessionState(str, Enum):
    SCHEDULED = "scheduled"
    ACTIVE = "active"
    REVIEW = "review"
    FINALIZED = "finalized"
    CANCELLED = "cancelled"


class AttendanceStatus(str, Enum):
    UNRESOLVED = "unresolved"
    PRESENT = "present"
    ABSENT = "absent"
    LATE = "late"
    EXCUSED = "excused"


class AttendanceTransitionError(ValueError):
    """Raised when a requested class-session transition is forbidden."""


@dataclass(frozen=True)
class StartDecision:
    actual_room_id: str
    camera_id: str
    actual_start: datetime
    actual_end: datetime
    override_reason: str | None


def start_session(
    *, state: str, scheduled_room_id: str, requested_room_id: str | None,
    scheduled_start: datetime, scheduled_end: datetime,
    requested_start: datetime | None, requested_end: datetime | None,
    camera_id: str | None, override_reason: str | None,
) -> StartDecision:
    if state != SessionState.SCHEDULED:
        raise AttendanceTransitionError("Only a scheduled class can be started.")
    room_id = requested_room_id or scheduled_room_id
    actual_start = requested_start or scheduled_start
    actual_end = requested_end or scheduled_end
    changed = room_id != scheduled_room_id or actual_start != scheduled_start or actual_end != scheduled_end
    if changed and not (override_reason or "").strip():
        raise AttendanceTransitionError("A reason is required for a room or time override.")
    if actual_end <= actual_start:
        raise AttendanceTransitionError("Class end time must be after start time.")
    if not camera_id:
        raise AttendanceTransitionError("The actual room has no enabled attendance camera.")
    return StartDecision(room_id, camera_id, actual_start, actual_end, override_reason.strip() if changed else None)


def end_session(state: str) -> SessionState:
    if state != SessionState.ACTIVE:
        raise AttendanceTransitionError("Only an active class can be ended.")
    return SessionState.REVIEW


def review_attendance(*, session_state: str, status: str, reason: str | None) -> AttendanceStatus:
    if session_state != SessionState.REVIEW:
        raise AttendanceTransitionError("Attendance can be reviewed only after class ends.")
    try:
        selected = AttendanceStatus(status)
    except ValueError as exc:
        raise AttendanceTransitionError("Invalid attendance status.") from exc
    if selected is AttendanceStatus.UNRESOLVED:
        raise AttendanceTransitionError("Review must resolve the attendance status.")
    if selected in {AttendanceStatus.LATE, AttendanceStatus.EXCUSED} and not (reason or "").strip():
        raise AttendanceTransitionError("Late and excused decisions require a reason.")
    return selected


def finalize_session(*, state: str, unresolved_count: int) -> SessionState:
    if state != SessionState.REVIEW:
        raise AttendanceTransitionError("Only a reviewed class can be finalized.")
    if unresolved_count != 0:
        raise AttendanceTransitionError("Every unresolved student must be reviewed before finalization.")
    return SessionState.FINALIZED
