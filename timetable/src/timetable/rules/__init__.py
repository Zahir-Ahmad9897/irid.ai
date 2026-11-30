"""Organization timetable rule catalog and rule profiles (catalog v1).

A stored profile is ``{"catalog_version": 1, "preset": "<id>", "rules": {...}}``
where ``rules`` holds only the organization's changes from the preset, so an
organization that accepts a preset stores (and reviews) nothing else.

Profiles are trusted only when resolved by the service from the gateway's
server-side copy. Resolution fails closed: unknown rules, changes to locked
rules, unsupported modes, unknown parameters and out-of-range values are
rejected with a message naming the rule.
"""
from __future__ import annotations

import json
from copy import deepcopy
from functools import lru_cache
from pathlib import Path

DEFAULT_PRESET = "uet-mardan"
# Soft-rule priorities map to objective weights. Ratios matter, not values.
PRIORITY_WEIGHTS = {"low": 1, "medium": 2, "high": 4, "maximum": 8}
_ROOT = Path(__file__).parent
_PROFILE_KEYS = {"catalog_version", "preset", "rules"}
_CHANGE_KEYS = {"mode", "params", "priority"}


class RuleProfileError(ValueError):
    """A rule profile is invalid; the message is safe to show to administrators."""


@lru_cache(maxsize=1)
def catalog() -> dict:
    return json.loads((_ROOT / "catalog.json").read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def _rules_by_id() -> dict[str, dict]:
    return {rule["id"]: rule for rule in catalog()["rules"]}


@lru_cache(maxsize=1)
def presets() -> dict[str, dict]:
    loaded = {}
    for path in sorted((_ROOT / "presets").glob("*.json")):
        preset = json.loads(path.read_text(encoding="utf-8"))
        loaded[preset["id"]] = preset
    return loaded


def public_catalog() -> dict:
    """Catalog plus preset summaries and values, for the rule editor."""
    return {
        "catalog_version": catalog()["catalog_version"],
        "priorities": list(catalog()["priorities"]),
        "default_preset": DEFAULT_PRESET,
        "rules": deepcopy(catalog()["rules"]),
        "presets": [
            {"id": item["id"], "title": item["title"], "description": item["description"],
             "rules": _preset_rules(item["id"])}
            for item in presets().values()
        ],
    }


def _preset_rules(preset_id: str) -> dict[str, dict]:
    """Every catalog rule's value under a preset (locked rules use their only mode)."""
    preset = presets()[preset_id]["rules"]
    resolved = {}
    for rule in catalog()["rules"]:
        entry = preset.get(rule["id"], {})
        resolved[rule["id"]] = {
            "mode": entry.get("mode", rule["modes"][0]),
            "params": dict(entry.get("params", {})),
            "priority": entry.get("priority", "low") if rule.get("priority") else None,
        }
    return resolved


def _check_param(rule: dict, name: str, value) -> float | int:
    spec = rule.get("params", {}).get(name)
    if spec is None:
        raise RuleProfileError(f"'{rule['title']}' has no setting named '{name}'.")
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise RuleProfileError(f"'{rule['title']}': {spec['label']} must be a number.")
    if spec["type"] == "integer" and value != int(value):
        raise RuleProfileError(f"'{rule['title']}': {spec['label']} must be a whole number.")
    if not spec["min"] <= value <= spec["max"]:
        raise RuleProfileError(
            f"'{rule['title']}': {spec['label']} must be between {spec['min']} and {spec['max']} {spec['unit']}."
        )
    steps = (value - spec["min"]) / spec["step"]
    if abs(steps - round(steps)) > 1e-9:
        raise RuleProfileError(f"'{rule['title']}': {spec['label']} must be in steps of {spec['step']} {spec['unit']}.")
    return int(value) if spec["type"] == "integer" else float(value)


def _resolve(profile: dict | None) -> tuple[dict, dict]:
    """Return (normalized stored profile, full resolved rule values)."""
    profile = {} if profile is None else profile
    if not isinstance(profile, dict) or set(profile) - _PROFILE_KEYS:
        raise RuleProfileError("The timetable rule profile is malformed.")
    version = profile.get("catalog_version", catalog()["catalog_version"])
    if version != catalog()["catalog_version"]:
        raise RuleProfileError("The timetable rules were saved for a different rule catalog version. Review and save them again.")
    preset_id = profile.get("preset") or DEFAULT_PRESET
    if preset_id not in presets():
        raise RuleProfileError("The selected timetable rule preset does not exist.")
    base = _preset_rules(preset_id)
    resolved = deepcopy(base)
    changes = profile.get("rules") or {}
    if not isinstance(changes, dict):
        raise RuleProfileError("The timetable rule changes are malformed.")
    by_id = _rules_by_id()
    for rule_id, change in changes.items():
        rule = by_id.get(rule_id)
        if rule is None:
            raise RuleProfileError(f"Unknown timetable rule '{rule_id}'.")
        if not isinstance(change, dict) or set(change) - _CHANGE_KEYS:
            raise RuleProfileError(f"'{rule['title']}' has malformed settings.")
        if rule["locked"] and change:
            raise RuleProfileError(f"'{rule['title']}' cannot be changed: {rule['lock_reason']}")
        entry = resolved[rule_id]
        if "mode" in change:
            if change["mode"] not in rule["modes"]:
                raise RuleProfileError(f"'{rule['title']}' cannot be set to '{change['mode']}'.")
            entry["mode"] = change["mode"]
        if "params" in change:
            if not isinstance(change["params"], dict):
                raise RuleProfileError(f"'{rule['title']}' has malformed settings.")
            for name, value in change["params"].items():
                entry["params"][name] = _check_param(rule, name, value)
        if "priority" in change:
            if not rule.get("priority") or change["priority"] not in PRIORITY_WEIGHTS:
                raise RuleProfileError(f"'{rule['title']}' does not accept priority '{change['priority']}'.")
            entry["priority"] = change["priority"]

    minimum, preferred = resolved["section.daily_minimum"], resolved["section.preferred_daily_sessions"]
    if minimum["mode"] == "hard" and preferred["mode"] == "soft" \
            and preferred["params"]["sessions"] < minimum["params"]["sessions"]:
        raise RuleProfileError("Preferred sessions per attended day cannot be lower than the required minimum.")

    # Store only real differences from the preset: minimum review surface.
    normalized_changes = {}
    for rule_id, entry in resolved.items():
        original = base[rule_id]
        diff = {}
        if entry["mode"] != original["mode"]:
            diff["mode"] = entry["mode"]
        params = {name: value for name, value in entry["params"].items() if original["params"].get(name) != value}
        if params:
            diff["params"] = params
        if entry["priority"] != original["priority"]:
            diff["priority"] = entry["priority"]
        if diff:
            normalized_changes[rule_id] = diff
    normalized = {"catalog_version": catalog()["catalog_version"], "preset": preset_id, "rules": normalized_changes}
    return normalized, resolved


def normalize_profile(profile: dict | None) -> dict:
    """Validate a profile and keep only its differences from the preset."""
    return _resolve(profile)[0]


def resolve_rules(profile: dict | None) -> dict:
    """Every catalog rule's effective mode, parameters and priority."""
    return _resolve(profile)[1]


def apply_rule_profile(payload: dict, profile: dict | None) -> dict:
    """Write the effective rules into the solver contract, replacing client values.

    Policy values sent by a browser are never authoritative: every value the
    catalog governs is overwritten from the resolved profile.
    """
    normalized, rules = _resolve(profile)
    config = payload.setdefault("config", {})

    def enabled(rule_id: str) -> bool:
        return rules[rule_id]["mode"] != "off"

    def param(rule_id: str, name: str):
        return rules[rule_id]["params"][name]

    config["max_borrow_distance_m"] = param("room.borrow_distance", "metres")
    config["walking_speed_m_per_min"] = param("teacher.travel_time", "walking_speed")
    config["siblings_different_days"] = enabled("course.siblings_different_days")
    config["teacher_once_per_section_per_day"] = enabled("teacher.once_per_section_per_day")

    modes = dict(config.get("constraint_modes") or {})
    if enabled("section.daily_minimum"):
        minimum = param("section.daily_minimum", "sessions")
        modes["section_daily_minimum"] = "hard"
    else:
        minimum = 1
        modes["section_daily_minimum"] = "soft"
    config["min_sessions_per_active_day"] = minimum
    config["preferred_sessions_per_active_day"] = (
        max(minimum, param("section.preferred_daily_sessions", "sessions"))
        if enabled("section.preferred_daily_sessions") else minimum
    )
    if enabled("section.max_idle_gap"):
        config["max_section_idle_minutes"] = param("section.max_idle_gap", "minutes")
        modes["section_idle_gap"] = "hard"
    else:
        config.pop("max_section_idle_minutes", None)
        modes["section_idle_gap"] = "off"
    config["constraint_modes"] = modes

    weights = dict(config.get("weights") or {})
    for rule_id, key in (("teacher.idle_gap", "teacher_gaps"), ("room.borrow_distance_cost", "borrowed_room_dist")):
        weights[key] = PRIORITY_WEIGHTS[rules[rule_id]["priority"]] if enabled(rule_id) else 0
    config["weights"] = weights

    tick_minutes = int(config.get("tick_minutes") or 30)
    daily_ticks = (int(round(param("teacher.daily_limit", "hours") * 60 / tick_minutes))
                   if enabled("teacher.daily_limit") else None)
    keep_preferences = enabled("teacher.preferred_window")
    for teacher in payload.get("teachers") or []:
        teacher["max_daily_ticks"] = daily_ticks
        if not keep_preferences:
            teacher["preferred_start_time"] = None
            teacher["preferred_end_time"] = None
    payload["rule_profile"] = normalized
    return payload
