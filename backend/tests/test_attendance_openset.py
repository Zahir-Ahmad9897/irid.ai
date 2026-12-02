"""Browser attendance path: FR-ATTEND-MATCH-001, FR-ATTEND-TRACK-016, NFR-ATTEND-PRIV-015."""
import os

import numpy as np
import pytest

os.environ.setdefault("DATABASE_URL", "postgresql://test:test@localhost/test")

from api.services import recognition  # noqa: E402
from src.recognizer import FaceRecognizer  # noqa: E402

ROSTER = ["student-1", "student-2"]
TEACHER = {"organization_role": "teacher", "organization_id": "org-a", "sub": "teacher-user", "department_ids": []}


class _Gallery:
    def __init__(self, ranked):
        self.ranked = ranked
        self.calls = []

    def rank_identities(self, org, embedding, limit=2, person_ids=None):
        self.calls.append(person_ids)
        return self.ranked[:limit]


def identify(ranked, threshold=0.40):
    gallery = _Gallery(ranked)
    return FaceRecognizer._identify_in_roster(gallery, "org-a", np.zeros(4), threshold, ROSTER), gallery


def test_roster_member_with_clear_margin_matches_and_search_is_open_set():
    (name, person, score, matched), gallery = identify([
        {"person_id": "student-1", "display_name": "Ayesha", "score": 0.71},
        {"person_id": "student-2", "display_name": "Bilal", "score": 0.40}])
    assert matched and person == "student-1" and name == "Ayesha" and score == 0.71
    assert gallery.calls == [None]  # whole organization gallery, not the roster


def test_visitor_nearest_to_own_template_is_unknown_and_not_named():
    (name, person, _score, matched), _ = identify([
        {"person_id": "visitor", "display_name": "Visitor", "score": 0.80},
        {"person_id": "student-1", "display_name": "Ayesha", "score": 0.45}])
    assert not matched and person is None and name == "Unknown"


def test_look_alike_inside_margin_is_not_matched():
    (_name, person, _score, matched), _ = identify([
        {"person_id": "student-1", "display_name": "Ayesha", "score": 0.62},
        {"person_id": "sibling", "display_name": "Sana", "score": 0.60}])
    assert not matched and person is None


def test_below_threshold_is_not_matched():
    (_name, _person, _score, matched), _ = identify([{"person_id": "student-1", "display_name": "A", "score": 0.35}])
    assert not matched


def test_empty_gallery_is_unknown():
    (_name, person, score, matched), _ = identify([])
    assert (person, score, matched) == (None, 0.0, False)


class _Recognizer:
    def __init__(self):
        self.kwargs = None

    def recognize(self, **kwargs):
        self.kwargs = kwargs
        yield {"bbox": [0, 0, 10, 10], "name": "Student", "similarity": 0.8, "matched": True, "person_id": "p1",
               "liveness": {"status": "live", "score": 0.99, "model": "m", "frames_evaluated": 5,
                            "threshold": 0.5, "spoof_threshold": 0.5}}


@pytest.fixture
def attendance_env(monkeypatch):
    marks, logged = [], []
    monkeypatch.setattr(recognition.attendance, "get_roster_person_ids", lambda _s: ["p1"])
    monkeypatch.setattr(recognition.attendance, "mark_live_match", lambda *args: marks.append(args) or True)
    monkeypatch.setattr(recognition, "insert_log", lambda **kwargs: logged.append(kwargs))
    monkeypatch.setattr(recognition, "identity_agreement", recognition.IdentityAgreement(2, 20))
    return marks, logged


def frame(recognizer, stream="stream-123456"):
    return recognition.recognize_faces(recognizer, np.zeros((10, 10, 3), dtype=np.uint8), TEACHER,
                                       "video", stream, None, session_id="s1")


def test_one_accepted_frame_does_not_mark_two_do(attendance_env):
    marks, _ = attendance_env
    recognizer = _Recognizer()
    assert frame(recognizer).attendance_updated == 0 and marks == []
    assert frame(recognizer).attendance_updated == 1 and len(marks) == 1
    assert recognizer.kwargs["roster_person_ids"] == ["p1"]


def test_agreement_is_per_stream(attendance_env):
    marks, _ = attendance_env
    frame(_Recognizer(), "stream-aaaaaaaa")
    frame(_Recognizer(), "stream-bbbbbbbb")
    assert marks == []


def test_classroom_sightings_stay_out_of_the_security_log(attendance_env):
    _, logged = attendance_env
    frame(_Recognizer())
    frame(_Recognizer())
    assert logged == []


def test_agreement_window_expires():
    now = [0.0]
    agreement = recognition.IdentityAgreement(2, 20, clock=lambda: now[0])
    assert not agreement.confirm("s", "p")
    now[0] = 25.0
    assert not agreement.confirm("s", "p")
    now[0] = 30.0
    assert agreement.confirm("s", "p")


def decide(ranked, threshold=0.40):
    return FaceRecognizer._roster_decision(_Gallery(ranked), "org-a", np.zeros(4), threshold, ROSTER)


def test_registered_student_of_another_class_is_reported_not_in_class_but_never_named():
    """FR-ATTEND-MATCH-002: known, but not on this roster -> not_in_class, no name, no mark."""
    name, person, score, matched, status = decide([
        {"person_id": "batch-7-student", "display_name": "Other Batch", "score": 0.78},
        {"person_id": "student-1", "display_name": "Ayesha", "score": 0.41}])
    assert (name, person, matched, status) == ("Unknown", None, False, "not_in_class")
    assert score == 0.78


def test_unclear_or_weak_non_roster_face_stays_unknown():
    weak = decide([{"person_id": "batch-7-student", "display_name": "X", "score": 0.30}])
    unclear = decide([
        {"person_id": "batch-7-student", "display_name": "X", "score": 0.62},
        {"person_id": "student-1", "display_name": "Ayesha", "score": 0.61}])
    anonymous = decide([{"person_id": None, "display_name": None, "score": 0.9}])
    assert weak[4] is None and unclear[4] is None and anonymous[4] is None


def test_roster_match_reports_on_roster_and_schema_forbids_naming_outsiders():
    from api.schemas import DetectionPrediction
    assert decide([{"person_id": "student-1", "display_name": "Ayesha", "score": 0.71}])[4] == "on_roster"
    with pytest.raises(ValueError):
        DetectionPrediction(bbox=[0, 0, 1, 1], name="Other Batch", similarity=0.8, matched=False, roster_status="not_in_class")
    ok = DetectionPrediction(bbox=[0, 0, 1, 1], name="Unknown", similarity=0.8, matched=False, roster_status="not_in_class")
    assert ok.person_id is None
