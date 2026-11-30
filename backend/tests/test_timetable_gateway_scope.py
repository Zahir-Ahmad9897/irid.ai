import sys
from contextlib import contextmanager
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from api.routers.platform_gateway import _validate_timetable_scope


def _mock_day_settings(monkeypatch):
    class Result:
        @staticmethod
        def fetchone():
            return {"day_start": "08:00:00", "day_end": "17:00:00", "break_start": "13:00:00", "break_end": "14:00:00"}

    class Connection:
        @staticmethod
        def execute(*_args, **_kwargs):
            return Result()

    @contextmanager
    def get_db(organization_id):
        assert organization_id == 'org-a'
        yield Connection()

    monkeypatch.setitem(sys.modules, "src.db", SimpleNamespace(get_tenant_db=get_db))


def test_department_admin_cannot_submit_another_department_before_solver_runs():
    user = {
        "organization_id": "org-a",
        "organization_role": "department_admin",
        "department_ids": ["11111111-1111-1111-1111-111111111111"],
        "modules": ["timetable"],
    }
    payload = {"departments": [{"id": "22222222-2222-2222-2222-222222222222"}]}
    with pytest.raises(HTTPException) as exc:
        _validate_timetable_scope(payload, user)
    assert exc.value.status_code == 403


def test_department_admin_cannot_enable_organization_room_pool():
    department_id = "11111111-1111-1111-1111-111111111111"
    user = {
        "organization_id": "org-a", "organization_role": "department_admin",
        "department_ids": [department_id], "modules": ["timetable"],
    }
    payload = {
        "departments": [{"id": department_id}],
        "batches": [{"id": "semester", "dept": department_id}],
        "enforce_ownership": False,
    }

    with pytest.raises(HTTPException) as exc:
        _validate_timetable_scope(payload, user)

    assert exc.value.status_code == 403
    assert "pooling policy" in exc.value.detail.lower()


def test_organization_admin_cannot_disable_owner_approval():
    user = {
        "organization_id": "org-a", "organization_role": "org_admin",
        "department_ids": [], "modules": ["timetable"],
    }
    payload = {
        "departments": [{"id": "11111111-1111-1111-1111-111111111111"}],
        "enforce_ownership": False,
    }

    with pytest.raises(HTTPException) as exc:
        _validate_timetable_scope(payload, user)

    assert exc.value.status_code == 403
    assert "pooling policy" in exc.value.detail.lower()


def test_empty_department_selection_is_rejected_before_solver_runs():
    user = {
        "organization_id": "org-a", "organization_role": "org_admin",
        "department_ids": [], "modules": ["timetable"],
    }
    with pytest.raises(HTTPException) as exc:
        _validate_timetable_scope({"departments": []}, user)
    assert exc.value.status_code == 400


@pytest.mark.parametrize("start", ["07:30", "10:00", None])
def test_unapproved_morning_start_is_rejected_against_institution_settings(start, monkeypatch):
    _mock_day_settings(monkeypatch)
    user = {
        "organization_id": "org-a", "organization_role": "org_admin",
        "department_ids": [], "modules": ["timetable"],
    }
    payload = {
        "departments": [{"id": "11111111-1111-1111-1111-111111111111"}],
        "config": {"day_start_time": start, "break_start_time": "13:00", "break_end_time": "14:00", "day_end_time": "17:00"},
    }
    with pytest.raises(HTTPException) as exc:
        _validate_timetable_scope(payload, user)
    assert exc.value.status_code == 409


def test_break_and_day_end_are_checked_against_institution_settings(monkeypatch):
    _mock_day_settings(monkeypatch)
    user = {
        "organization_id": "org-a", "organization_role": "org_admin",
        "department_ids": [], "modules": ["timetable"],
    }
    payload = {
        "departments": [{"id": "11111111-1111-1111-1111-111111111111"}],
        "config": {"day_start_time": "08:00", "break_start_time": "12:00", "break_end_time": "13:00", "day_end_time": "16:00"},
    }
    with pytest.raises(HTTPException) as exc:
        _validate_timetable_scope(payload, user)
    assert exc.value.status_code == 409


def _manual_payload():
    return {
        "data_source": "manual",
        "config": {
            "day_start_time": "08:00", "day_end_time": "17:00",
            "break_start_time": "13:00", "break_end_time": "14:00",
        },
        "departments": [
            {"id": "se", "code": "SE", "name": "Software"},
            {"id": "ee", "code": "EE", "name": "Electrical"},
        ],
        "teachers": [{"id": "teacher", "name": "Teacher", "home_dept": "ee", "scheduling_type": "secondary-capable"}],
        "rooms": [{"id": "room", "name": "Room 1", "dept": "se", "allowed_departments": ["ee"]}],
        "batches": [{"id": "se-7", "dept": "se", "semester": "Semester 7", "active_days": [0, 2, 4]}],
        "sections": [{"id": "se-7-a", "batch_id": "se-7", "name": "A", "student_count": 40}],
        "courses": [{
            "id": "assignment", "source_course_id": "course", "name": "Architecture",
            "batch": "se-7", "owner_department": "se", "teacher": "teacher",
            "req_room_type": "lecture", "session_hours": 1.5, "sessions_per_week": 2,
            "assignment_role": "secondary", "sections": ["se-7-a"],
        }],
    }


def test_external_manual_payload_accepts_visiting_teacher_and_section_capacity():
    user = {"account_type": "external_user", "modules": ["timetable"]}
    assert _validate_timetable_scope(_manual_payload(), user) is None


def test_external_manual_payload_rejects_section_from_another_semester():
    user = {"account_type": "external_user", "modules": ["timetable"]}
    payload = _manual_payload()
    payload["sections"][0]["batch_id"] = "unknown"
    with pytest.raises(HTTPException) as exc:
        _validate_timetable_scope(payload, user)
    assert exc.value.status_code == 400
    assert "section" in exc.value.detail.lower()


def test_institution_room_grants_are_revalidated_server_side(monkeypatch):
    room_id = "33333333-3333-3333-3333-333333333333"
    department_id = "11111111-1111-1111-1111-111111111111"

    class Result:
        def __init__(self, *, one=None, many=None):
            self.one = one
            self.many = many or []

        def fetchone(self):
            return self.one

        def fetchall(self):
            return self.many

    class Connection:
        @staticmethod
        def execute(sql, _params=None):
            if "FROM organization_settings" in sql:
                return Result(one={"day_start": "08:00:00", "day_end": "17:00:00", "break_start": "13:00:00", "break_end": "14:00:00"})
            if "FROM departments" in sql:
                return Result(many=[{"id": department_id}])
            if "FROM rooms room" in sql:
                return Result(many=[{
                    "id": room_id, "department_id": department_id, "room_type": "lab",
                    "capacity": 30, "allowed_departments": [],
                }])
            return Result(many=[])

    @contextmanager
    def get_db(organization_id):
        assert organization_id == 'org-a'
        yield Connection()

    monkeypatch.setitem(sys.modules, "src.db", SimpleNamespace(get_tenant_db=get_db))
    user = {
        "organization_id": "org-a", "organization_role": "org_admin",
        "department_ids": [], "modules": ["timetable"],
    }
    request_payload = {
        "data_source": "system",
        "config": {"day_start_time": "08:00", "day_end_time": "17:00", "break_start_time": "13:00", "break_end_time": "14:00"},
        "departments": [{"id": department_id}],
        "rooms": [{
            "id": room_id, "dept": department_id, "type": "lab", "capacity": 30,
            "allowed_departments": ["22222222-2222-2222-2222-222222222222"],
        }],
        "batches": [], "courses": [], "teachers": [],
    }

    with pytest.raises(HTTPException) as exc:
        _validate_timetable_scope(request_payload, user)

    assert exc.value.status_code == 409
    assert "sharing approvals changed" in exc.value.detail


def _pool_connection(room_id, home, other):
    class Result:
        def __init__(self, *, one=None, many=None):
            self.one, self.many = one, many or []

        def fetchone(self):
            return self.one

        def fetchall(self):
            return self.many

    class Connection:
        @staticmethod
        def execute(sql, _params=None):
            if "FROM organization_settings" in sql:
                return Result(one={"day_start": "08:00:00", "day_end": "17:00:00", "break_start": "13:00:00", "break_end": "14:00:00"})
            if "FROM departments" in sql:
                return Result(many=[{"id": home}, {"id": other}])
            if "FROM rooms room" in sql:
                return Result(many=[{"id": room_id, "department_id": home, "room_type": "lab", "capacity": 30, "allowed_departments": []}])
            return Result(many=[])

    @contextmanager
    def get_db(_organization_id):
        yield Connection()

    return get_db


def test_organization_admin_pools_all_department_rooms_without_grants(monkeypatch):
    room_id = "33333333-3333-3333-3333-333333333333"
    home, other = "11111111-1111-1111-1111-111111111111", "22222222-2222-2222-2222-222222222222"
    monkeypatch.setitem(sys.modules, "src.db", SimpleNamespace(get_tenant_db=_pool_connection(room_id, home, other)))
    payload = {
        "data_source": "system",
        "config": {"day_start_time": "08:00", "day_end_time": "17:00", "break_start_time": "13:00", "break_end_time": "14:00"},
        "departments": [{"id": home}, {"id": other}],
        "rooms": [{"id": room_id, "dept": home, "type": "lab", "capacity": 30, "allowed_departments": []}],
        "batches": [], "courses": [], "teachers": [],
    }
    user = {"organization_id": "org-a", "organization_role": "org_admin", "department_ids": [], "modules": ["timetable"]}
    _validate_timetable_scope(payload, user)
    assert payload["rooms"][0]["allowed_departments"] == [other]
