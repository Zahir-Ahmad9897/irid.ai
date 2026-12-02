"""FR-ATTEND-EDGE-REVIEW-001: reviewed room-camera sightings reach attendance.

A reviewer who names a rostered student on a pending Review event marks that
student present with reviewer-confirmed camera evidence, in one transaction
with the event update and audit rows. Spoof-suspected events, closed sessions,
off-roster people and existing decisions are never changed. Teachers get a
read-only list of the session's pending sightings without scores or ids.
"""
from tests.route_helpers import flat_routes
import contextlib
import os
from datetime import datetime, timezone

import pytest

os.environ.setdefault("DATABASE_URL", "postgresql://test:test@localhost/test")

from api.core.errors import DomainError
from api.routers import attendance as attendance_router
from api.services import edge_admin

ADMIN = {"organization_id": "org-a", "sub": "reviewer-1", "organization_role": "org_admin"}
DEPT_ADMIN = {"organization_id": "org-a", "sub": "reviewer-2", "organization_role": "department_admin",
              "department_ids": ["d1"]}
TEACHER = {"organization_id": "org-a", "sub": "teacher-user", "organization_role": "teacher"}
SESSION = "11111111-1111-1111-1111-111111111111"
EVENT = "22222222-2222-2222-2222-222222222222"
STUDENT = "33333333-3333-3333-3333-333333333333"
OUTSIDER = "44444444-4444-4444-4444-444444444444"
CAPTURED = datetime(2026, 11, 30, 9, 12, tzinfo=timezone.utc)


class Result:
    def __init__(self, rows):
        self.rows = rows

    def fetchone(self):
        return self.rows[0] if self.rows else None

    def fetchall(self):
        return self.rows


class FakeDb:
    """Tiny in-memory model of the rows the review transaction touches."""

    def __init__(self, *, outcome="review", session_state="active", record=None, event_org="org-a",
                 event_dept="d1", session_id=SESSION):
        self.event = {"event_id": EVENT, "organization_id": event_org, "department_id": event_dept,
                      "outcome": outcome, "attendance_session_id": session_id, "captured_at": CAPTURED,
                      "review_state": "pending", "person_id": None, "display_name": None}
        self.session = {"state": session_state, "department_id": "d1", "organization_id": "org-a"}
        self.records = {STUDENT: dict(record or {"status": "unresolved", "evidence_status": "not_seen"})}
        self.audits = []
        self.statements = []

    def execute(self, sql, params=None):
        self.statements.append(sql)
        text = " ".join(sql.split())
        if text.startswith("SELECT e.id::text AS event_id, e.outcome"):
            e = self.event
            depts = params["depts"]
            visible = (e["organization_id"] == params["org"] and e["review_state"] == "pending"
                       and (depts is None or e["department_id"] in depts))
            assert "FOR UPDATE" in text
            return Result([e] if visible else [])
        if text.startswith("UPDATE recognition_events"):
            self.event.update(review_state="reassigned", person_id=params["person"],
                              display_name=params["name"], reviewed_by=params["actor"])
            return Result([{"event_id": EVENT, "department_id": self.event["department_id"],
                            "outcome": self.event["outcome"], "review_state": "reassigned",
                            "person_id": params["person"], "display_name": params["name"]}])
        if text.startswith("SELECT state, department_id::text AS department_id FROM class_sessions"):
            assert "FOR UPDATE" in text and params[1] == "org-a"
            return Result([self.session])
        if text.startswith("UPDATE attendance_records"):
            student = params[-1]
            row = self.records.get(student)
            if row and row["status"] == "unresolved" and row["evidence_status"] in {"not_seen", "uncertain"}:
                row.update(status="present", evidence_status=params[0], reviewed_by=params[1],
                           review_reason=params[2], first_seen_at=row.get("first_seen_at") or params[3])
                return Result([{"student_id": student, "status": row["status"]}])
            return Result([])
        if text.startswith("SELECT 1 FROM attendance_records"):
            return Result([{"x": 1}] if params[1] in self.records else [])
        if text.startswith("INSERT INTO tenant_audit_events"):
            self.audits.append({"organization_id": params[0], "actor": params[2], "action": params[3],
                                "target_type": params[4], "target_id": params[5]})
            return Result([])
        raise AssertionError(f"unexpected SQL: {text[:80]}")


class FakeRepo:
    def __init__(self, name="Ayesha Khan"):
        self.name = name
        self.reviewed = []

    def get_identity_name(self, person_id, organization_id):
        return self.name

    def review_event(self, event_id, organization_id, departments, **kwargs):
        self.reviewed.append(kwargs)
        return {"event_id": event_id, "department_id": "d1", "outcome": "review", "review_state": kwargs["state"]}


def reassign_via(db):
    return lambda user, event_id, **kwargs: edge_admin.reassign_in_transaction(db, user, event_id, **kwargs)


def review(db, user=ADMIN, person=STUDENT, action="reassign", note="Seen at the door"):
    return edge_admin.review_event(user, EVENT, action, person, note, repo=FakeRepo(), reassign=reassign_via(db))


def test_reassign_marks_rostered_student_present_with_reviewer_evidence_and_audit():
    db = FakeDb()
    result = review(db)
    assert result["attendance"] == {"marked": True, "session_id": SESSION, "status": "present",
                                    "evidence_status": "uncertain"}
    record = db.records[STUDENT]
    assert record["status"] == "present" and record["evidence_status"] == "uncertain"
    assert record["reviewed_by"] == "reviewer-1" and "confirmed by a reviewer" in record["review_reason"]
    assert record["first_seen_at"] == CAPTURED
    assert [a["action"] for a in db.audits] == ["recognition_event.reassigned",
                                                "attendance_record.camera_review_confirmed"]
    assert all(a["actor"] == "reviewer-1" and a["organization_id"] == "org-a" for a in db.audits)


def test_review_still_open_in_teacher_review_state():
    db = FakeDb(session_state="review")
    assert review(db)["attendance"]["marked"] is True


@pytest.mark.parametrize("state", ["finalized", "cancelled", "scheduled"])
def test_closed_session_is_not_changed(state):
    db = FakeDb(session_state=state)
    result = review(db)
    assert result["attendance"] == {"marked": False, "reason": "session_closed"}
    assert db.records[STUDENT]["status"] == "unresolved"
    assert [a["action"] for a in db.audits] == ["recognition_event.reassigned"]


def test_spoof_suspected_is_never_marked_present():
    db = FakeDb(outcome="spoof_suspected")
    result = review(db)
    assert result["attendance"] == {"marked": False, "reason": "spoof_suspected"}
    assert db.records[STUDENT]["status"] == "unresolved"
    assert not any("attendance_records" in sql or "class_sessions" in sql for sql in db.statements)


def test_person_outside_the_roster_is_not_added():
    db = FakeDb()
    result = review(db, person=OUTSIDER)
    assert result["attendance"] == {"marked": False, "reason": "not_on_roster"}
    assert OUTSIDER not in db.records


@pytest.mark.parametrize("record", [
    {"status": "unresolved", "evidence_status": "live_match"},  # camera already accepted
    {"status": "absent", "evidence_status": "manual"},  # teacher already decided
])
def test_existing_evidence_or_teacher_decision_is_not_overridden(record):
    db = FakeDb(record=record)
    result = review(db)
    assert result["attendance"] == {"marked": False, "reason": "already_recorded"}
    assert db.records[STUDENT] == record


def test_security_event_without_session_only_reassigns():
    db = FakeDb(session_id=None)
    assert review(db)["attendance"] == {"marked": False, "reason": "no_attendance_session"}


def test_other_tenant_or_department_event_is_404_and_untouched():
    for db, user in ((FakeDb(event_org="org-b"), ADMIN), (FakeDb(event_dept="d2"), DEPT_ADMIN)):
        with pytest.raises(DomainError) as error:
            review(db, user=user)
        assert error.value.status_code == 404
        assert db.records[STUDENT]["status"] == "unresolved" and not db.audits


def test_confirm_never_marks_attendance_and_rejects_a_named_person():
    repo = FakeRepo()
    audits = []
    original = edge_admin.audit
    edge_admin.audit = lambda *args, **kwargs: audits.append(args[1])
    try:
        result = edge_admin.review_event(ADMIN, EVENT, "confirm", None, None, repo=repo,
                                         reassign=lambda *a, **k: pytest.fail("confirm must not reassign"))
    finally:
        edge_admin.audit = original
    assert result["attendance"] == {"marked": False, "reason": "no_person_named"}
    assert audits == ["recognition_event.confirmed"]
    with pytest.raises(DomainError) as error:
        edge_admin.review_event(ADMIN, EVENT, "confirm", STUDENT, None, repo=repo)
    assert error.value.status_code == 422


def test_review_routes_stay_admin_only_and_tenant_scoped():
    from api.routers import edge as edge_router
    route = next(r for r in edge_router.admin_router.routes if r.path.endswith("/review"))
    assert "require_recognition_user" in {dep.call.__name__ for dep in route.dependant.dependencies}
    assert edge_router.tenant_database_context in {d.dependency for d in edge_router.admin_router.dependencies}


# ---- teacher read-only sightings ------------------------------------------

class SightingsDb:
    def __init__(self, owned=True, rows=None):
        self.owned = owned
        self.rows = rows if rows is not None else [
            {"event_id": "e1", "outcome": "review", "display_name": None, "captured_at": CAPTURED,
             "candidate_name": "Ayesha"},
            {"event_id": "e2", "outcome": "spoof_suspected", "display_name": None, "captured_at": CAPTURED,
             "candidate_name": None},
        ]
        self.params = []

    def execute(self, sql, params=None):
        self.params.append(params)
        text = " ".join(sql.split())
        if text.startswith("SELECT cs.state FROM class_sessions"):
            assert "course_offering_teachers" in text and params["user"] == "teacher-user"
            return Result([{"state": "review"}] if self.owned else [])
        if text.startswith("SELECT e.id::text AS event_id, e.outcome, e.display_name"):
            assert params[0] == "org-a" and "review_state='pending'" in text
            selected = text.split(" FROM ", 1)[0]  # what is returned, not what is joined on
            assert "similarity" not in selected and "person_id" not in selected
            assert "CASE WHEN e.outcome='review' THEN p.name END AS candidate_name" in selected
            return Result(self.rows)
        raise AssertionError(text[:80])


def sightings(db, user=TEACHER):
    return edge_admin.list_session_sightings(user, SESSION, db=lambda: contextlib.nullcontext(db))


def test_teacher_sees_pending_sightings_without_scores():
    result = sightings(SightingsDb())
    assert result["possible_matches"] == 1 and result["spoof_suspected"] == 1
    assert result["session_state"] == "review"
    assert all(set(item) == {"event_id", "outcome", "display_name", "captured_at", "candidate_name"}
               for item in result["sightings"])
    response = attendance_router.SessionSightingsResponse(**result)
    assert response.sightings[0].outcome == "review"
    assert response.sightings[0].candidate_name == "Ayesha" and response.sightings[1].candidate_name is None


def test_sightings_require_the_teacher_of_that_session():
    with pytest.raises(DomainError) as error:
        sightings(SightingsDb(owned=False))
    assert error.value.status_code == 404
    with pytest.raises(DomainError) as error:
        sightings(SightingsDb(), user=ADMIN)
    assert error.value.status_code == 403


def test_sightings_route_requires_attendance_module_and_tenant_scope():
    route = next(r for r in attendance_router.router.routes if r.path.endswith("/camera-sightings"))
    assert "require_attendance_user" in {dep.call.__name__ for dep in route.dependant.dependencies}
    assert route.methods == {"GET"}
    from api import main
    assert any(getattr(r, "path", "").endswith("/camera-sightings") for r in flat_routes(main.app))


def test_reviewer_late_grace_matches_auth_service_close_rule():
    """SQA D8: the reviewer UPDATE hard-codes the grace; it must equal the close rule."""
    import inspect
    import re
    from pathlib import Path
    from api.services import edge_admin
    js = (Path(__file__).resolve().parents[2] / "auth-service" / "src" / "attendance-session-policy.js").read_text(encoding="utf-8")
    js_grace = int(re.search(r"LATE_ARRIVAL_GRACE_MINUTES\s*=\s*(\d+)", js).group(1))
    sql = inspect.getsource(edge_admin._mark_reviewed_attendance)
    assert edge_admin.LATE_ARRIVAL_GRACE_MINUTES == js_grace
    assert f"interval '{js_grace} minutes'" in sql
