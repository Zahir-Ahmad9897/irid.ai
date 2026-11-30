"""FR-ATTEND-RECOG-002: live recognition stops cleanly when the class ends.

A teacher's browser must get an explicit 409 once the session is no longer
live, instead of a silent "success, 0 updated" or a generic 404, so the
capture loop can stop and release the camera.
"""
import os

import numpy as np
import pytest

os.environ.setdefault("DATABASE_URL", "postgresql://test:test@localhost/test")

from api.core.errors import DomainError
from api.services import attendance as attendance_service
from api.services import recognition

TEACHER = {"organization_role": "teacher", "organization_id": "org-a", "sub": "teacher-user", "department_ids": []}


def test_unknown_or_foreign_session_is_404(monkeypatch):
    monkeypatch.setattr(attendance_service.attendance, "get_teacher_active_session", lambda *_: None)
    with pytest.raises(DomainError) as error:
        attendance_service.get_teacher_session_camera_id(TEACHER, "s1")
    assert error.value.status_code == 404


def test_ended_session_is_409_with_review_guidance(monkeypatch):
    monkeypatch.setattr(attendance_service.attendance, "get_teacher_active_session",
                        lambda *_: {"camera_id": None, "is_live": False})
    with pytest.raises(DomainError) as error:
        attendance_service.get_teacher_session_camera_id(TEACHER, "s1")
    assert error.value.status_code == 409
    assert "ended" in error.value.detail


def test_live_session_returns_its_camera(monkeypatch):
    monkeypatch.setattr(attendance_service.attendance, "get_teacher_active_session",
                        lambda *_: {"camera_id": "cam-1", "is_live": True})
    assert attendance_service.get_teacher_session_camera_id(TEACHER, "s1") == "cam-1"


def test_non_teacher_cannot_use_attendance_capture():
    with pytest.raises(DomainError) as error:
        attendance_service.get_teacher_session_camera_id({**TEACHER, "organization_role": "org_admin"}, "s1")
    assert error.value.status_code == 403


class _Recognizer:
    def recognize(self, **_kwargs):
        yield {"bbox": [0, 0, 10, 10], "name": "Student", "similarity": 0.8, "matched": True,
               "person_id": "p1", "liveness": {"status": "live", "score": 0.99, "model": "m", "frames_evaluated": 5, "threshold": 0.5, "spoof_threshold": 0.5}}


def test_session_ending_mid_frame_is_reported_not_silently_ignored(monkeypatch):
    monkeypatch.setattr(recognition, "identity_agreement", recognition.IdentityAgreement(1, 20))
    monkeypatch.setattr(recognition.attendance, "get_roster_person_ids", lambda _s: ["p1"])
    monkeypatch.setattr(recognition.attendance, "mark_live_match", lambda *_: None)  # session closed
    logged = []
    monkeypatch.setattr(recognition, "insert_log", lambda **kwargs: logged.append(kwargs))
    with pytest.raises(DomainError) as error:
        recognition.recognize_faces(_Recognizer(), np.zeros((10, 10, 3), dtype=np.uint8), TEACHER,
                                    "video", "stream-123456", None, session_id="s1")
    assert error.value.status_code == 409
    assert logged == []


def test_accepted_live_match_counts_as_update(monkeypatch):
    monkeypatch.setattr(recognition, "identity_agreement", recognition.IdentityAgreement(1, 20))
    monkeypatch.setattr(recognition.attendance, "get_roster_person_ids", lambda _s: ["p1"])
    monkeypatch.setattr(recognition.attendance, "mark_live_match", lambda *_: True)
    monkeypatch.setattr(recognition, "insert_log", lambda **_kwargs: None)
    result = recognition.recognize_faces(_Recognizer(), np.zeros((10, 10, 3), dtype=np.uint8), TEACHER,
                                         "video", "stream-123456", None, session_id="s1")
    assert result.attendance_updated == 1
