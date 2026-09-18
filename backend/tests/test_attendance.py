from datetime import datetime, timedelta, timezone

import pytest

from src.attendance import (
    AttendanceStatus, AttendanceTransitionError, SessionState,
    end_session, finalize_session, review_attendance, start_session,
)


NOW = datetime(2026, 9, 12, 9, 0, tzinfo=timezone.utc)


def valid_start(**overrides):
    values = dict(
        state="scheduled", scheduled_room_id="room-2", requested_room_id=None,
        scheduled_start=NOW, scheduled_end=NOW + timedelta(hours=1),
        requested_start=None, requested_end=None, camera_id="camera-2", override_reason=None,
    )
    values.update(overrides)
    return start_session(**values)


def test_scheduled_session_resolves_without_teacher_configuration():
    decision = valid_start()
    assert decision.actual_room_id == "room-2"
    assert decision.camera_id == "camera-2"
    assert decision.override_reason is None


def test_room_override_uses_resolved_new_room_camera():
    decision = valid_start(requested_room_id="room-3", camera_id="camera-3", override_reason="Room 2 unavailable")
    assert decision.actual_room_id == "room-3"
    assert decision.camera_id == "camera-3"


@pytest.mark.parametrize("changes", [
    {"requested_room_id": "room-3"},
    {"requested_start": NOW + timedelta(minutes=10)},
    {"requested_end": NOW + timedelta(minutes=50)},
])
def test_override_requires_reason(changes):
    with pytest.raises(AttendanceTransitionError):
        valid_start(**changes)


def test_start_fails_without_room_camera():
    with pytest.raises(AttendanceTransitionError):
        valid_start(camera_id=None)


@pytest.mark.parametrize("state", ["active", "review", "finalized", "cancelled"])
def test_only_scheduled_session_starts(state):
    with pytest.raises(AttendanceTransitionError):
        valid_start(state=state)


def test_end_moves_active_to_review():
    assert end_session("active") is SessionState.REVIEW


def test_late_and_excused_require_reason():
    for status in ("late", "excused"):
        with pytest.raises(AttendanceTransitionError):
            review_attendance(session_state="review", status=status, reason=None)


def test_review_can_mark_present_or_absent():
    assert review_attendance(session_state="review", status="present", reason=None) is AttendanceStatus.PRESENT
    assert review_attendance(session_state="review", status="absent", reason=None) is AttendanceStatus.ABSENT


def test_finalize_rejects_unresolved_students():
    with pytest.raises(AttendanceTransitionError):
        finalize_session(state="review", unresolved_count=1)


def test_finalized_state_is_terminal():
    with pytest.raises(AttendanceTransitionError):
        end_session("finalized")
    with pytest.raises(AttendanceTransitionError):
        finalize_session(state="finalized", unresolved_count=0)
