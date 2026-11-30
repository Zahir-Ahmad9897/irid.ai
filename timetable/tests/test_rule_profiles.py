"""Rule catalog v1: presets, profile validation (fail closed) and solver mapping."""
from copy import deepcopy

import pytest
from fastapi import HTTPException

from timetable import api
from timetable.home_priority import prepare_snapshot
from timetable.rules import (
    PRIORITY_WEIGHTS, RuleProfileError, _check_param, apply_rule_profile, catalog,
    normalize_profile, presets, public_catalog, resolve_rules,
)
from timetable.solver import solve
from timetable.validator import validate_solution


def frontend_payload():
    """The policy values the web generator sends today (TimetableGenerator.jsx)."""
    return {
        "config": {
            "tick_minutes": 30, "min_sessions_per_active_day": 2, "preferred_sessions_per_active_day": 3,
            "walking_speed_m_per_min": 80, "max_section_idle_minutes": 60, "max_borrow_distance_m": 1500,
            "constraint_modes": {"section_daily_minimum": "hard", "section_idle_gap": "hard"},
            "weights": {"borrowed_room_dist": 1, "consecutive_days_penalty": 10, "teacher_gaps": 0,
                        "max_daily_ticks_penalty": 5},
        },
        "teachers": [{"id": "t", "max_daily_ticks": 10, "preferred_start_time": "09:00", "preferred_end_time": "12:00"}],
    }


def test_catalog_lists_21_hard_and_6_soft_rules_with_unique_ids():
    rules = catalog()["rules"]
    assert len({rule["id"] for rule in rules}) == len(rules)
    assert sum(rule["nature"] == "hard" for rule in rules) == 21
    assert sum(rule["nature"] == "soft" for rule in rules) == 6
    for rule in rules:
        assert rule["locked"] == bool(rule.get("lock_reason")), rule["id"]
        assert rule["modes"], rule["id"]


@pytest.mark.parametrize("preset_id", sorted(presets()))
def test_every_preset_gives_every_editable_rule_a_valid_value(preset_id):
    resolved = resolve_rules({"preset": preset_id})
    for rule in catalog()["rules"]:
        entry = resolved[rule["id"]]
        assert entry["mode"] in rule["modes"], rule["id"]
        assert set(entry["params"]) == set(rule.get("params", {})), rule["id"]
        for name, value in entry["params"].items():
            assert _check_param(rule, name, value) == value
        if rule["locked"]:
            assert rule["id"] not in presets()[preset_id]["rules"], f"{preset_id} sets locked {rule['id']}"


def test_default_profile_reproduces_todays_uet_mardan_policy_exactly():
    expected = deepcopy(frontend_payload())
    applied = apply_rule_profile(frontend_payload(), None)
    for key, value in expected["config"].items():
        assert applied["config"][key] == value, key
    assert applied["config"]["siblings_different_days"] is True
    assert applied["config"]["teacher_once_per_section_per_day"] is True
    assert applied["teachers"] == expected["teachers"]
    assert applied["rule_profile"] == {"catalog_version": 1, "preset": "uet-mardan", "rules": {}}


def test_browser_submitted_policy_values_are_overwritten():
    payload = frontend_payload()
    payload["config"].update(min_sessions_per_active_day=1, max_section_idle_minutes=240,
                             constraint_modes={"section_daily_minimum": "soft", "section_idle_gap": "off"})
    payload["teachers"][0]["max_daily_ticks"] = 99
    applied = apply_rule_profile(payload, None)
    assert applied["config"]["min_sessions_per_active_day"] == 2
    assert applied["config"]["max_section_idle_minutes"] == 60
    assert applied["config"]["constraint_modes"] == {"section_daily_minimum": "hard", "section_idle_gap": "hard"}
    assert applied["teachers"][0]["max_daily_ticks"] == 10


def test_profile_changes_map_to_solver_settings():
    profile = {"rules": {
        "section.daily_minimum": {"mode": "off"},
        "section.max_idle_gap": {"mode": "off"},
        "teacher.daily_limit": {"params": {"hours": 6.5}},
        "teacher.preferred_window": {"mode": "off"},
        "teacher.idle_gap": {"mode": "soft", "priority": "high"},
        "course.siblings_different_days": {"mode": "off"},
        "teacher.once_per_section_per_day": {"mode": "off"},
    }}
    applied = apply_rule_profile(frontend_payload(), profile)
    config = applied["config"]
    assert config["min_sessions_per_active_day"] == 1
    assert config["preferred_sessions_per_active_day"] == 3
    assert config["constraint_modes"] == {"section_daily_minimum": "soft", "section_idle_gap": "off"}
    assert "max_section_idle_minutes" not in config
    assert config["weights"]["teacher_gaps"] == PRIORITY_WEIGHTS["high"]
    assert config["siblings_different_days"] is False and config["teacher_once_per_section_per_day"] is False
    teacher = applied["teachers"][0]
    assert teacher["max_daily_ticks"] == 13
    assert teacher["preferred_start_time"] is None and teacher["preferred_end_time"] is None


def test_daily_limit_off_removes_the_cap():
    applied = apply_rule_profile(frontend_payload(), {"rules": {"teacher.daily_limit": {"mode": "off"}}})
    assert applied["teachers"][0]["max_daily_ticks"] is None


def test_stored_profile_keeps_only_real_differences_from_the_preset():
    profile = normalize_profile({"preset": "uet-mardan", "rules": {
        "section.max_idle_gap": {"mode": "hard", "params": {"minutes": 60}},  # same as preset
        "teacher.daily_limit": {"params": {"hours": 6}},
    }})
    assert profile == {"catalog_version": 1, "preset": "uet-mardan",
                       "rules": {"teacher.daily_limit": {"params": {"hours": 6}}}}


def test_switching_preset_needs_no_other_input():
    rules = resolve_rules({"preset": "generic-university"})
    assert rules["section.daily_minimum"]["mode"] == "off"
    assert rules["section.max_idle_gap"]["params"]["minutes"] == 120


@pytest.mark.parametrize("profile, message", [
    ({"rules": {"no.such_rule": {}}}, "Unknown timetable rule"),
    ({"rules": {"core.room_no_overlap": {"mode": "off"}}}, "cannot be changed"),
    ({"rules": {"time.break": {"mode": "hard"}}}, "cannot be changed"),
    ({"rules": {"teacher.travel_time": {"mode": "off"}}}, "cannot be set to 'off'"),
    ({"rules": {"section.max_idle_gap": {"params": {"minutes": 45}}}}, "steps of 30"),
    ({"rules": {"section.max_idle_gap": {"params": {"minutes": 600}}}}, "between 30 and 240"),
    ({"rules": {"section.daily_minimum": {"params": {"sessions": 2.5}}}}, "whole number"),
    ({"rules": {"section.daily_minimum": {"params": {"sessions": True}}}}, "must be a number"),
    ({"rules": {"section.daily_minimum": {"params": {"count": 2}}}}, "no setting named"),
    ({"rules": {"section.daily_minimum": {"priority": "high"}}}, "does not accept priority"),
    ({"rules": {"teacher.idle_gap": {"priority": "urgent"}}}, "does not accept priority"),
    ({"rules": {"section.daily_minimum": {"params": {"sessions": 4}}}}, "cannot be lower than the required minimum"),
    ({"rules": {"section.daily_minimum": {"enabled": True}}}, "malformed"),
    ({"preset": "missing"}, "preset does not exist"),
    ({"catalog_version": 2}, "different rule catalog version"),
    ({"unexpected": 1}, "malformed"),
])
def test_invalid_profiles_fail_closed_with_a_named_reason(profile, message):
    with pytest.raises(RuleProfileError, match=message):
        normalize_profile(profile)


def test_api_validate_endpoint_returns_400_with_the_reason():
    with pytest.raises(HTTPException) as error:
        api.validate_rule_profile(api.RuleProfileRequest(profile={"rules": {"core.completeness": {"mode": "off"}}}))
    assert error.value.status_code == 400 and "cannot be changed" in error.value.detail
    accepted = api.validate_rule_profile(api.RuleProfileRequest(profile={"rules": {"teacher.daily_limit": {"params": {"hours": 6}}}}))
    assert accepted["changes"] == 1


def test_public_catalog_exposes_presets_with_values_for_the_editor():
    public = public_catalog()
    assert public["default_preset"] == "uet-mardan"
    preset = next(item for item in public["presets"] if item["id"] == "uet-mardan")
    assert preset["rules"]["section.daily_minimum"] == {"mode": "hard", "params": {"sessions": 2}, "priority": None}


def _two_sessions_one_day():
    """One teacher, two courses for one section, only one active day."""
    return {
        "config": {
            "tick_minutes": 30, "day_start_time": "08:00", "break_start_time": "13:00",
            "break_end_time": "14:00", "day_end_time": "17:00", "working_days": ["Mon"],
            "time_limit_sec": 10, "num_workers": 2,
        },
        "departments": [{"id": "d", "x": 0, "y": 0}],
        "teachers": [{"id": "t", "home_dept": "d"}],
        "rooms": [{"id": "r", "dept": "d", "type": "lecture", "capacity": 40}],
        "batches": [{"id": "b", "dept": "d", "active_days": [0]}],
        "sections": [{"id": "s", "batch_id": "b", "student_count": 30}],
        "courses": [
            {"id": course, "batch": "b", "teacher": "t", "credit_hours": 3, "req_room_type": "lecture",
             "session_hours": 1.5, "sessions_per_week": 1, "sections": ["s"]}
            for course in ("c1", "c2")
        ],
    }


@pytest.mark.parametrize("mode, feasible", [("hard", False), ("off", True)])
def test_teacher_once_per_section_switch_reaches_solver_and_validator(mode, feasible):
    payload = apply_rule_profile(_two_sessions_one_day(), {"rules": {"teacher.once_per_section_per_day": {"mode": mode}}})
    data = prepare_snapshot(payload)
    result = solve(data)
    assert (result["status"] in ("OPTIMAL", "FEASIBLE")) is feasible
    if feasible:
        assert validate_solution(data, result) == []
        data["config"]["teacher_once_per_section_per_day"] = True
        assert any("more than once" in item for item in validate_solution(data, result))
