"""SQA (independent) tests for automatic attendance: edge ingest + open-set matching.

Tests named `test_sqa_defect_*` are expected to FAIL on the current code and
document a defect; `test_sqa_*` without that prefix are regression coverage.
"""
import os
from datetime import timedelta
from types import SimpleNamespace

import numpy as np
import pytest

os.environ.setdefault("DATABASE_URL", "postgresql://test:test@localhost/test")

from api.services.edge_ingest import EdgeRuntime, process_crop  # noqa: E402
from src.recognizer import FaceRecognizer  # noqa: E402
from tests.test_edge_ingest import (NOW, FakeAttendance, FakeRecognizer, FakeRepo, device, jpeg,  # noqa: E402
                                    live_policy, message)

CTX = {"context_jpeg_b64": jpeg((256, 256, 3)), "context_bbox": [80, 80, 176, 176]}
STUDENT = [{"person_id": "student-1", "display_name": "S", "score": 0.7}]


def run(runtime, recognizer, repo, msg, attendance, now=NOW):
    return process_crop(runtime, recognizer, device("attendance"), msg, now=now, repo=repo, attendance=attendance)


class FlakyRepo(FakeRepo):
    """upsert_event fails the first `failures` times (transient DB error)."""

    def __init__(self, *args, failures=1, **kwargs):
        super().__init__(*args, **kwargs)
        self.failures = failures

    def upsert_event(self, event, notify_payload=None):
        if self.failures:
            self.failures -= 1
            raise RuntimeError("transient database error")
        super().upsert_event(event, notify_payload)


# ---- FR-ATTEND-TRACK-016 x FR-ATTEND-EDGE-003 --------------------------------

def test_sqa_defect_retried_message_counts_twice_toward_identity_agreement():
    """One physical crop, retried after a transient failure, must count once.

    Sequence: crop1 (live, Review because only one live vote), crop2 (live,
    Known, agreement=1) fails at persistence and is released; the edge retries
    crop2 with the same message_id. Only ONE Known frame exists, so
    ATTENDANCE_MIN_AGREEING_FRAMES=2 must not be met.
    """
    repo, runtime, attendance = FlakyRepo(live_policy(), failures=0), EdgeRuntime(), FakeAttendance()
    recognizer = FakeRecognizer(STUDENT, liveness=["live", "live", "live"])
    run(runtime, recognizer, repo, message(**CTX), attendance)
    crop2 = message(kind="best", **CTX)
    repo.failures = 1
    with pytest.raises(RuntimeError):
        run(runtime, recognizer, repo, crop2, attendance)
    assert attendance.marked == []
    run(runtime, recognizer, repo, crop2, attendance)  # retry of the same message
    assert attendance.marked == [], "a single Known crop retried once must not satisfy 2 agreeing frames"


def test_sqa_defect_resent_identical_final_crop_counts_as_second_agreeing_frame():
    """The edge re-sends its best crop as `final` (tracks.py). An identical crop is
    deduplicated as an embedding sample, but it still increments agreeing_crops
    and appends another liveness vote, so one distinct Known frame marks."""
    repo, runtime, attendance = FakeRepo(live_policy()), EdgeRuntime(), FakeAttendance()
    recognizer = FakeRecognizer(STUDENT, liveness=["live", "live", "live"])
    run(runtime, recognizer, repo, message(**CTX), attendance)  # Review (1 live vote)
    run(runtime, recognizer, repo, message(kind="best", **CTX), attendance)  # Known, agreement 1
    # Same pixels re-sent as final with a new message id.
    run(runtime, recognizer, repo, message(kind="final", **CTX), attendance)
    assert attendance.marked == [], "a re-sent identical crop is not a second agreeing frame"


# ---- FR-ATTEND-EDGE-002 back-to-back classes ----------------------------------

class SwitchingAttendance(FakeAttendance):
    def __init__(self):
        super().__init__()
        self.sessions = []

    def mark_live_match(self, session_id, org, person_id, similarity, seen_at=None):
        self.sessions.append(session_id)
        return super().mark_live_match(session_id, org, person_id, similarity, seen_at)


def test_sqa_defect_student_staying_on_same_track_is_marked_in_next_back_to_back_class():
    """Track state (attendance_marked) is keyed by camera+track, not by session.
    A student who stays in the room from class A into class B keeps the same
    edge track id; class B must still get its own mark."""
    repo, runtime, attendance = FakeRepo(live_policy(), session="session-A"), EdgeRuntime(), SwitchingAttendance()
    recognizer = FakeRecognizer(STUDENT, liveness=["live"] * 10)
    for kind in ("early", "best", "best"):
        run(runtime, recognizer, repo, message(kind=kind, **CTX), attendance)
    assert attendance.sessions == ["session-A"]
    later = NOW + timedelta(minutes=1)
    repo.session = "session-B"  # class A ended, class B started on the same camera
    for _ in range(3):
        msg = message(kind="best", captured_at=later.isoformat(), **CTX)
        run(runtime, recognizer, repo, msg, attendance, now=later)
    assert attendance.sessions == ["session-A", "session-B"], "class B attendance was never marked"


# ---- FR-ATTEND-MATCH-001: edge and teacher-device share the rule ----------------

def test_sqa_defect_edge_attendance_camera_policy_can_bypass_server_minimum_margin():
    """Per-camera edge policy (admin editable, margin 0..0.3) decides attendance
    marks. With margin=0 a roster student 0.02 above a non-roster look-alike is
    marked, although ATTENDANCE_MIN_MARGIN (0.05) rejects the same scores on the
    teacher-device path."""
    repo, runtime, attendance = FakeRepo(live_policy(margin=0.0)), EdgeRuntime(), FakeAttendance()
    ranked = [{"person_id": "student-1", "display_name": "S", "score": 0.60},
              {"person_id": "look-alike", "display_name": "L", "score": 0.58}]
    recognizer = FakeRecognizer(ranked, liveness=["live"] * 5)
    for kind in ("early", "best", "best"):
        run(runtime, recognizer, repo, message(kind=kind, **CTX), attendance)
    assert attendance.marked == [], "look-alike within the server attendance margin was marked present"


def test_sqa_edge_non_roster_top_with_roster_runner_up_never_marks():
    repo, runtime, attendance = FakeRepo(live_policy()), EdgeRuntime(), FakeAttendance()
    ranked = [{"person_id": "visitor", "display_name": "V", "score": 0.90},
              {"person_id": "student-1", "display_name": "S", "score": 0.50}]
    recognizer = FakeRecognizer(ranked, liveness=["live"] * 5)
    for kind in ("early", "best", "best", "final"):
        run(runtime, recognizer, repo, message(kind=kind, **CTX), attendance)
    assert attendance.marked == []
    assert all(e["person_id"] is None and e["display_name"] is None for e in repo.events)
    assert all(e["candidate_person_id"] is None for e in repo.events)


# ---- FR-ATTEND-MATCH-001: multi-template gallery ranking -----------------------

class _Store:
    def __init__(self, items):
        self.items = items
        self.limits = []

    def search(self, organization_id, embedding, model_version=None, limit=20, **kwargs):
        self.limits.append(limit)
        return sorted(self.items, key=lambda item: item.score, reverse=True)[:limit]


def _gallery(items):
    recognizer = FaceRecognizer.__new__(FaceRecognizer)
    recognizer.vector_store = _Store(items)
    recognizer.model_version = "test"
    recognizer.active_identity_checker = lambda org, person: True
    return recognizer


def test_sqa_defect_runner_up_hidden_by_many_templates_of_top_identity_bypasses_margin():
    """rank_identities asks the vector store for 40 templates. A roster student
    with 40+ templates (no per-person cap exists) pushes a non-roster look-alike
    out of the window, runner_up becomes None and the margin check passes."""
    items = [SimpleNamespace(person_id="student-1", display_name="Ayesha", score=0.62 - i * 0.0001)
             for i in range(45)]
    items.append(SimpleNamespace(person_id="look-alike", display_name="Sana", score=0.611))
    recognizer = _gallery(items)
    name, person, score, matched = recognizer._identify_in_roster("org", np.zeros(4), 0.40, ["student-1"])
    assert not matched, "look-alike 0.009 below the top was hidden by template count; margin not applied"


def test_sqa_full_window_of_one_identity_uses_lowest_score_as_runner_up_bound():
    """More templates than the store window (100): the unseen runner-up scores at
    most the lowest returned score, so that bound applies the margin (fail closed)."""
    items = [SimpleNamespace(person_id="student-1", display_name="Ayesha", score=0.62 - i * 0.0001)
             for i in range(150)]
    items.append(SimpleNamespace(person_id="look-alike", display_name="Sana", score=0.6))
    recognizer = _gallery(items)
    ranked = recognizer.rank_identities("org", np.zeros(4), limit=2)
    assert ranked[1]["person_id"] is None and ranked[1]["score"] == pytest.approx(0.62 - 99 * 0.0001)
    _n, _p, _s, matched = recognizer._identify_in_roster("org", np.zeros(4), 0.40, ["student-1"])
    assert not matched


def test_sqa_rank_identities_dedupes_templates_and_keeps_order():
    items = [SimpleNamespace(person_id="a", display_name="A", score=0.7),
             SimpleNamespace(person_id="a", display_name="A", score=0.69),
             SimpleNamespace(person_id="b", display_name="B", score=0.5)]
    ranked = _gallery(items).rank_identities("org", np.zeros(4), limit=2)
    assert [r["person_id"] for r in ranked] == ["a", "b"]


@pytest.mark.parametrize("top,second,expected", [
    (0.55, 0.50, True),   # margin 0.05 exactly (float gives 0.05000000000000004)
    (0.40, 0.30, True),   # threshold exactly 0.40
    (0.3999, 0.20, False),
    (0.60, 0.5501, False),
])
def test_sqa_margin_and_threshold_boundaries(top, second, expected):
    """'beats the runner-up by at least the configured margin' and '>= threshold'."""
    class G:
        def rank_identities(self, org, embedding, limit=2, person_ids=None):
            return [{"person_id": "student-1", "display_name": "S", "score": top},
                    {"person_id": "other", "display_name": "O", "score": second}]
    _n, _p, _s, matched = FaceRecognizer._identify_in_roster(G(), "org", np.zeros(4), 0.40, ["student-1"])
    assert matched is expected


def test_sqa_defect_exact_margin_boundary_rejected_by_float_rounding():
    """0.45 - 0.40 = 0.04999999999999999 in binary floating point, so a gap of
    exactly the configured 0.05 is rejected while 0.55 - 0.50 is accepted.
    The rule is 'at least the margin'; the result must not depend on rounding."""
    class G:
        def rank_identities(self, org, embedding, limit=2, person_ids=None):
            return [{"person_id": "student-1", "display_name": "S", "score": 0.45},
                    {"person_id": "other", "display_name": "O", "score": 0.40}]
    _n, _p, _s, matched = FaceRecognizer._identify_in_roster(G(), "org", np.zeros(4), 0.40, ["student-1"])
    assert matched is True


# ---- configuration envelope (FR-ATTEND-TRACK-016: N >= 2; MATCH-001 margin) ----

def _config_under(env: dict) -> dict:
    import json
    import subprocess
    import sys
    code = ("import json,src.config as c;print(json.dumps({'n':c.ATTENDANCE_MIN_AGREEING_FRAMES,"
            "'margin':c.ATTENDANCE_MIN_MARGIN}))")
    backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    result = subprocess.run([sys.executable, "-c", code], cwd=backend_dir, capture_output=True, text=True,
                            env={**os.environ, **env}, timeout=120)
    if result.returncode != 0:
        return {"error": result.stderr.strip().splitlines()[-1] if result.stderr.strip() else "failed"}
    return json.loads(result.stdout.strip().splitlines()[-1])


def test_sqa_defect_config_accepts_single_frame_agreement_and_negative_margin():
    """Spec: N >= 2 agreeing frames; margin is a non-negative server setting.
    A deployment typo must fail closed at startup, not silently weaken marking."""
    single = _config_under({"ATTENDANCE_MIN_AGREEING_FRAMES": "1"})
    negative = _config_under({"ATTENDANCE_MIN_MARGIN": "-0.5"})
    assert "error" in single or single["n"] >= 2, f"ATTENDANCE_MIN_AGREEING_FRAMES=1 accepted: {single}"
    assert "error" in negative or negative["margin"] >= 0, f"ATTENDANCE_MIN_MARGIN=-0.5 accepted: {negative}"


def test_sqa_edge_decide_accepts_exact_margin_boundary():
    """SQA D9 on the edge path: a gap equal to the policy margin is Known."""
    from src.edge.decision import Candidate, DecisionPolicy, Outcome, decide
    policy = DecisionPolicy(t_high=0.40, t_low=0.28, margin=0.05)
    result = decide(policy, Candidate("a", "A", 0.45), Candidate("b", "B", 0.40))
    assert result.outcome is Outcome.KNOWN
