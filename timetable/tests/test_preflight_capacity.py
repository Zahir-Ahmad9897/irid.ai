import json

import pytest

from timetable.preflight import preflight


def payload(day_end="16:00"):
    return {
        "config": {
            "tick_minutes": 30,
            "day_start_time": "08:00",
            "break_start_time": "13:00",
            "break_end_time": "14:00",
            "day_end_time": day_end,
            "working_days": ["Mon", "Tue", "Wed", "Thu", "Fri"],
        },
        "departments": [{"id": "d", "name": "Department", "x": 0, "y": 0}],
        "teachers": [{"id": f"t{i}", "name": f"Teacher {i}"} for i in range(14)],
        "rooms": [
            {"id": "lecture", "dept": "d", "type": "lecture"},
            {"id": "lab", "dept": "d", "type": "lab"},
        ],
        "batches": [{"id": "b", "dept": "d"}],
        "sections": [{"id": "s", "batch_id": "b"}],
        "courses": [
            *[{"id": f"c{i}", "teacher": f"t{i}", "batch": "b", "credit_hours": 3, "req_room_type": "lecture", "is_merged": False} for i in range(9)],
            *[{"id": f"l{i}", "teacher": f"t{i + 9}", "batch": "b", "credit_hours": 1, "req_room_type": "lab", "is_merged": False} for i in range(5)],
        ],
    }


def test_preflight_explains_overloaded_section(tmp_path, capsys):
    path = tmp_path / "input.json"
    path.write_text(json.dumps(payload()))
    with pytest.raises(SystemExit):
        preflight(path)
    output = capsys.readouterr().out
    assert "[SECTION] Department, b, section s needs 42 hours per week" in output
    assert "5 active day(s) provide only 35 hours" in output
    assert "ticks" not in output.split("PREFLIGHT FAILED:", 1)[1]


def test_five_pm_horizon_has_capacity_for_cs_seventh_semester(tmp_path):
    data = payload("17:00")
    data["sections"] = [
        {"id": section, "batch_id": "b"} for section in ("AI", "CS", "DS")
    ]
    for index, course in enumerate(data["courses"]):
        course["sections"] = [["AI"], ["CS"], ["DS"]][index % 3]
    path = tmp_path / "input.json"
    path.write_text(json.dumps(data))
    preflight(path)


def test_preflight_reports_reachable_lab_shortfall_in_hours(tmp_path, capsys):
    data = payload("17:00")
    data["courses"] = [
        {"id": f"lab-{index}", "name": f"Lab {index}", "teacher": f"t{index}", "batch": "b",
         "credit_hours": 1, "session_hours": 3, "sessions_per_week": 1,
         "req_room_type": "lab", "is_merged": False}
        for index in range(11)
    ]
    path = tmp_path / "input.json"
    path.write_text(json.dumps(data))
    with pytest.raises(SystemExit):
        preflight(path)
    output = capsys.readouterr().out
    assert "[ROOM] Department needs 33 hours of lab space per week" in output
    assert "provide only 30 hours" in output
    assert "Add or share lab capacity" in output


def test_preflight_reports_teacher_daily_limit_not_raw_week_length(tmp_path, capsys):
    data = payload("17:00")
    data["teachers"] = [{"id": "one", "name": "Dr Busy", "max_daily_ticks": 4}]
    data["courses"] = [
        {"id": f"course-{index}", "teacher": "one", "batch": "b", "credit_hours": 2,
         "session_hours": 2, "sessions_per_week": 1, "req_room_type": "lecture", "is_merged": False}
        for index in range(6)
    ]
    path = tmp_path / "input.json"
    path.write_text(json.dumps(data))
    with pytest.raises(SystemExit):
        preflight(path)
    assert "Dr Busy is assigned 12 hours per week, but can teach at most 10 hours" in capsys.readouterr().out


def test_preflight_limits_teacher_to_semester_available_days(tmp_path, capsys):
    data = payload("17:00")
    data["batches"][0]["active_days"] = [0, 1]
    data["teachers"] = [{"id": "one", "name": "Dr Limited", "max_daily_ticks": 10}]
    data["courses"] = [
        {"id": f"course-{index}", "teacher": "one", "batch": "b", "credit_hours": 2,
         "session_hours": 2, "sessions_per_week": 1, "req_room_type": "lecture", "is_merged": False}
        for index in range(6)
    ]
    path = tmp_path / "input.json"
    path.write_text(json.dumps(data))
    with pytest.raises(SystemExit):
        preflight(path)
    output = capsys.readouterr().out
    assert "Dr Limited is assigned 12 hours per week" in output
    assert "10 hours under the current daily limit and 2 available day(s)" in output


def test_preflight_reports_room_seat_capacity_with_course_and_section(tmp_path, capsys):
    data = payload("17:00")
    data["sections"][0]["student_count"] = 80
    data["rooms"][0]["capacity"] = 40
    data["courses"] = [{
        "id": "large", "name": "Large Lecture", "teacher": "t0", "batch": "b", "credit_hours": 2,
        "session_hours": 2, "sessions_per_week": 1, "req_room_type": "lecture", "is_merged": False,
    }]
    path = tmp_path / "input.json"
    path.write_text(json.dumps(data))
    with pytest.raises(SystemExit):
        preflight(path)
    output = capsys.readouterr().out
    assert "Large Lecture, section s, has 80 students" in output
    assert "no owned or approved borrowable lecture" in output
    assert "has enough seats" in output


def test_organization_pool_accepts_compatible_foreign_room_without_grant(tmp_path, capsys):
    data = payload("17:00")
    data["enforce_ownership"] = False
    data["departments"].append({"id": "other", "name": "Other", "x": 0, "y": 0})
    data["sections"][0]["student_count"] = 80
    data["rooms"] = [{
        "id": "foreign", "dept": "other", "type": "lecture", "capacity": 100,
        "allowed_departments": [],
    }]
    data["courses"] = [{
        "id": "large", "name": "Large Lecture", "teacher": "t0", "batch": "b",
        "credit_hours": 2, "session_hours": 2, "sessions_per_week": 1,
        "req_room_type": "lecture", "is_merged": False,
    }]
    path = tmp_path / "input.json"
    path.write_text(json.dumps(data))

    preflight(path)
    output = capsys.readouterr().out
    assert "organization-wide resource pool" in output
    assert "approved departments" not in output


def test_preflight_explains_same_teacher_section_daily_rule(tmp_path, capsys):
    data = payload("17:00")
    data["batches"][0]["active_days"] = [0, 1]
    data["teachers"] = [{"id": "one", "name": "Dr Repeat", "max_daily_ticks": 10}]
    data["courses"] = [{
        "id": "repeated", "teacher": "one", "batch": "b", "credit_hours": 3,
        "session_hours": 1, "sessions_per_week": 3, "req_room_type": "lecture", "is_merged": False,
    }]
    path = tmp_path / "input.json"
    path.write_text(json.dumps(data))
    with pytest.raises(SystemExit):
        preflight(path)
    output = capsys.readouterr().out
    assert "Dr Repeat has 3 weekly sessions with section s" in output
    assert "only 2 active day(s)" in output
    assert "only once per day" in output


def test_preflight_explains_section_with_too_few_sessions_for_daily_policy(tmp_path, capsys):
    data = payload("17:00")
    data["config"].update({
        "min_sessions_per_active_day": 2, "preferred_sessions_per_active_day": 3,
        "constraint_modes": {"section_daily_minimum": "hard"},
    })
    data["courses"] = [{
        "id": "single", "teacher": "t0", "batch": "b", "credit_hours": 1,
        "session_hours": 1, "sessions_per_week": 1, "req_room_type": "lecture", "is_merged": False,
    }]
    path = tmp_path / "input.json"
    path.write_text(json.dumps(data))

    with pytest.raises(SystemExit):
        preflight(path)

    output = capsys.readouterr().out
    assert "section s has only 1 weekly session(s)" in output
    assert "Add another weekly session or lower the minimum sessions-per-day policy" in output


def test_preflight_treats_default_daily_density_as_soft_policy(tmp_path, capsys):
    data = payload("17:00")
    data["config"].update({"min_sessions_per_active_day": 2, "preferred_sessions_per_active_day": 3})
    data["courses"] = [{
        "id": "single", "teacher": "t0", "batch": "b", "credit_hours": 1,
        "session_hours": 1, "sessions_per_week": 1, "req_room_type": "lecture", "is_merged": False,
    }]
    path = tmp_path / "input.json"
    path.write_text(json.dumps(data))

    preflight(path)

    assert "[POLICY]" in capsys.readouterr().out


def test_preflight_accepts_a_tenant_configured_break_window(tmp_path, capsys):
    """FR-TIMETABLE-004: the break is tenant-configurable, not fixed at 13:00-14:00."""
    data = payload("17:00")
    data["config"]["break_start_time"] = "12:30"
    data["config"]["break_end_time"] = "13:30"
    data["courses"] = data["courses"][:3]
    path = tmp_path / "input.json"
    path.write_text(json.dumps(data))
    preflight(path)
    assert "fixed at 13:00-14:00" not in capsys.readouterr().out


def test_preflight_names_courses_with_unavailable_teachers_instead_of_ids(tmp_path, capsys):
    data = payload("17:00")
    data["courses"] = [{
        "id": "c-uuid", "name": "Signals", "teacher": "missing-teacher-uuid", "batch": "b", "credit_hours": 2,
        "session_hours": 2, "sessions_per_week": 1, "req_room_type": "lecture", "is_merged": False,
    }]
    path = tmp_path / "input.json"
    path.write_text(json.dumps(data))
    with pytest.raises(SystemExit):
        preflight(path)
    output = capsys.readouterr().out
    assert "[COURSE] Signals is assigned to a teacher who is not available" in output
    assert "missing-teacher-uuid" not in output
    assert "c-uuid" not in output


def test_preflight_reports_a_course_on_an_inactive_semester_without_crashing(tmp_path, capsys):
    data = payload("17:00")
    data["courses"] = [{
        "id": "c1", "name": "Orphan Course", "teacher": "t0", "batch": "not-a-batch", "credit_hours": 2,
        "session_hours": 2, "sessions_per_week": 1, "req_room_type": "lecture", "is_merged": False,
    }]
    path = tmp_path / "input.json"
    path.write_text(json.dumps(data))
    with pytest.raises(SystemExit):
        preflight(path)
    output = capsys.readouterr().out
    assert "[COURSE] Orphan Course is assigned to a semester that is not active or not selected" in output
