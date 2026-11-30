# Timetable Rule Catalog — Design (DRAFT, not implemented)

Status: **Phase A implemented (2026-11-30)**: `timetable/src/timetable/rules/` (catalog, presets,
profile validation and mapping), `GET /timetable/rules/catalog`, gateway `GET|PUT /timetable/rules/profile`
(PUT: Org Admin only, audited), migration `136_timetable_rule_profiles.sql`. Phases B-E are not implemented.
Items marked **(exists)** describe code that predates this design.
Grounding: every "current" statement cites the file and line it came from (as of 2026-11-30).

## 1. Problem

Today the timetable rules are written directly into code, and several of them are UET Mardan policy
rather than universal rules:

| Hard-coded today | Where | Why it is institution-specific |
|---|---|---|
| Section must have >= 2 sessions on any day it attends, forced **hard** | `timetable/src/timetable/api.py` `_enforce_student_day_policy` (L124-145) | Other institutions allow 1-class days |
| Student idle gap clamped to 30-60 min, forced **hard** | same function | Others allow 90+ min gaps or don't care |
| Lab = 3 h; 3-credit lecture = 2 x 1.5 h; 2-credit = 2 h | `solver.py` `course_len` (L119-128), `preflight.py` `sess_len`, `home_priority.py` L530-531 | Credit-hour conventions differ |
| 30-minute slot grid only | `preflight.py` L74, `home_priority.py` L446 | Some use 45/50/60-min periods |
| One break window per day | config `break_start_time/break_end_time` | Some have prayer + lunch breaks, Friday long break |
| Mobile: weekdays 1-5 fixed, no "teacher meets section once per day" rule | `timetable-mobile/src/domain/validation.ts` | Two engines disagree on the same rule set |

Another organization cannot change any of this without a code change, and the web (Python CP-SAT)
and mobile (TypeScript DFS) engines can silently disagree.

## 2. Goal

1. Organizations **choose and configure** rules; they never write code.
2. One **rule catalog** is the single definition used by: pre-check, solver, independent validator
   (web), and the mobile generator/validator.
3. Every violation and diagnostic names the **rule id** that caused it.
4. An engine that does not support a hard rule in the profile **refuses to generate** (fail closed)
   instead of silently ignoring it.
5. UET Mardan's current behaviour becomes one saved **profile**, reproduced exactly (no behaviour
   change in the first phase).

Non-goals: free-text or AI-written rules executed as code; per-user rules.

## 3. Concepts

- **Rule type** (code, versioned): a reusable constraint with an id, a parameter schema, allowed
  modes, and allowed scopes. Implemented once per engine, with shared conformance tests.
- **Rule profile** (data, per organization, stored in PostgreSQL, versioned): which rule types are on,
  their mode (`hard`, `soft:<priority>`, `off`), parameters, and optional scoped overrides.
- **Core rules**: physically impossible to break (double-booking, completeness). Always hard; a profile
  cannot turn them off.
- **Generic primitives**: a few configurable rule types that express most institution-specific
  wishes without new code (unavailability windows, same-day/not-same-day pairs, count limits, pins).

Soft priorities are `low | medium | high | maximum`, mapped to lexicographic weights (the existing
teacher-preference scheme in `solver.py` L206-228 **(exists)**), so admins never tune raw numbers.

## 4. Catalog v1 — today's 21 hard + 6 soft rules, as rule types

Core (always hard):

| Id | Rule | Current code **(exists)** |
|---|---|---|
| `core.completeness` | Every required weekly session is scheduled exactly once | validator `[COMPLETENESS]` |
| `core.room_no_overlap` | A room hosts one session at a time (incl. blocked sessions) | `solver.py` L352-354 |
| `core.teacher_no_overlap` | A teacher teaches one session at a time | `solver.py` L379-393 |
| `core.section_no_overlap` | A section attends one session at a time | `solver.py` L459-464 |
| `core.room_type` | Session uses its required room type (lecture/lab) | `solver.py` L292 |
| `core.slot_grid` | Starts and durations align to the slot length | `preflight.py` L74 |

Configurable (default mode shown is the UET Mardan profile):

| Id | Parameters | UET Mardan mode | Current code **(exists)** |
|---|---|---|---|
| `time.teaching_day` | start, end | hard | `allowed_starts` L158-164 |
| `time.breaks` | list of windows, per weekday | hard (1 window) | `allowed_starts` |
| `time.active_days` | per semester weekdays | hard | `solver.py` L193 |
| `room.capacity` | — | hard | `solver.py` L293 |
| `room.ownership` | sharing grants; org-admin pooling | hard | `solver.py` L295 |
| `room.borrow_distance` | max metres | hard | `solver.py` L298 |
| `course.siblings_different_days` | — | hard | `solver.py` L247-250 |
| `course.duration_frequency` | allowed durations, credit mapping | hard | `course_len`, `home_priority.py` L530 |
| `teacher.once_per_section_per_day` | max meetings | hard | `solver.py` L256-270 |
| `teacher.travel_time` | walking speed | hard | `solver.py` L443-450 |
| `teacher.daily_limit` | hours | hard | `solver.py` L562-583 |
| `teacher.cross_department_approval` | — | hard | `home_priority.py` L528 |
| `section.daily_minimum` | min sessions per used day | hard (2) | `solver.py` L546-551, forced in `api.py` |
| `section.max_idle_gap` | minutes | hard (60) | `solver.py` L470-534, forced in `api.py` |
| `placement.pins` | pinned sessions/times | hard | `solver.py` L230-241 |
| `teacher.preferred_window` | window, priority | soft per teacher | `solver.py` L206-228 |
| `section.preferred_daily_sessions` | target | soft | `solver.py` L552-557 |
| `room.home_first` | — | soft (maximum) | `solver.py` L607-621 |
| `room.borrow_owner_inactive_days_first` | — | soft (high) | `solver.py` L336-350 |
| `room.borrow_distance_cost` | weight | soft (low) | `solver.py` L588-597 |
| `teacher.idle_gap` | weight | off | `solver.py` L435-441 |

New generic primitives (catalog v1, not implemented):

| Id | Example use |
|---|---|
| `generic.unavailable` | "Dr. X never on Friday", "Lab 2 closed Tue 14:00-16:00", "No classes Fri 12:30-14:30 (prayer)" |
| `generic.same_day` / `generic.not_same_day` | "Physics lab and Physics lecture not on the same day" |
| `generic.max_per_window` | "At most 2 labs per section per day", "Max 3 consecutive hours" |
| `generic.preferred_slots` | soft version of `unavailable` |

A rule that cannot be expressed this way becomes a **catalog change request**: we add a rule type with
code + conformance tests in both engines, then any organization can enable it.

## 5. Data contracts

Rule profile (stored per organization, resolved **server-side** by the gateway; the browser never
supplies an authoritative profile — INV-AUTH-002):

```json
{
  "catalog_version": 1,
  "profile_version": 7,
  "rules": [
    {"id": "section.daily_minimum", "mode": "hard", "params": {"min_sessions": 2}},
    {"id": "section.max_idle_gap", "mode": "hard", "params": {"minutes": 60},
     "overrides": [{"scope": {"department": "<id>"}, "params": {"minutes": 90}}]},
    {"id": "generic.unavailable", "mode": "hard",
     "params": {"teacher": "<id>", "weekday": 4, "start": "12:30", "end": "14:30"}}
  ]
}
```

Every violation/diagnostic gains `rule_id`, so UI repair cards route by rule instead of by message
text (today: `_TAG_TO_CARD` keyword routing in `api.py` L170-196).

Authorization (proposal):
- Org Admin: edit the organization profile.
- Department Admin: view; may tighten (not loosen) rules for its own department via overrides.
- Every profile change is audited (INV-AUDIT-001).

## 6. Engine structure (web)

One registry; each rule type implements up to four hooks:

| Hook | Used by | Example |
|---|---|---|
| `precheck(snapshot, params)` | Stage 0, before solving | `teacher.daily_limit`: weekly hours > limit x days → instant error |
| `allowed(session, day, start, room)` | Stage 1, domain shrinking | `time.breaks`, `time.active_days`, `generic.unavailable`, `room.capacity` |
| `encode(model, ctx, params, mode)` | CP-SAT | `section.max_idle_gap` |
| `check(snapshot, timetable, params)` | independent validator | every rule |

Stage 0 and Stage 1 (the agreed "step 1") are therefore generic by construction: they loop over the
enabled rules and call `precheck` / `allowed`; no rule is special-cased.

## 7. Web/mobile consistency

- A shared folder `timetable-rules/` holds `catalog.json` (ids, parameter JSON Schemas, modes,
  scopes), the profile JSON Schema, presets (`uet-mardan.json`, `generic-university.json`), and
  **conformance fixtures**: input + timetable + expected violations by rule id.
- Python validator and the mobile TypeScript validator must both pass every fixture (in each test suite).
- Each engine publishes `supported_rules`. If a profile enables a hard rule an engine does not support,
  that engine refuses to generate with "Rule X is not supported on this device; generate on the web".
- Note: `timetable-mobile/` is untracked by git, so how it consumes the shared folder is a decision
  (copy step with a hash check, or bring it into the repository).

## 8. Phases

| Phase | Delivers | Behaviour change |
|---|---|---|
| A | Catalog + profile schema + UET Mardan preset; gateway passes the resolved profile; `api.py` forced policy moves into the preset; violations carry `rule_id` | None (golden tests: identical constraints and results) |
| B | Step 1: generic Stage 0 pre-check + Stage 1 domain shrinking via `precheck`/`allowed` hooks | Faster failures and smaller models; same rules |
| C | Step 2/3: whole-organization model + hints + LNS improvement | Speed/quality |
| D | Generic primitives + Org Admin rule editor UI | New capability |
| E | Mobile: conformance fixtures, missing rules, `supported_rules` gate | Mobile matches web |

## 9. Verification plan

- Golden tests: UET Mardan preset reproduces today's model (same variable/constraint counts on fixtures)
  and today's validator results.
- Property tests: shrunk domains never remove a placement that the full rule set allows.
- Conformance fixtures run in both Python and TypeScript test suites.
- Fail-closed tests: unsupported hard rule, unknown rule id, invalid parameters.

## 10. Decisions (2026-11-30, product owner)

1. **Org Admin only** edits the rule profile. Department Admins and others can view it, not change it.
2. **Mobile is a fully independent app in its own repository** (`timetable-mobile`). It keeps its own
   local profile. Consistency is by contract only: the mobile repo carries a copy of `catalog.json` and
   the conformance fixtures, pinned to a `catalog_version`; no shared folder or runtime sync.
3. **Core rules are reviewable and editable by the Org Admin**, including at subscription/onboarding.
   Editable core rules expose safe parameters (slot length, room-type substitution such as
   "a lab may host a lecture"). Three stay locked because breaking them produces a timetable nobody can
   follow: a teacher, section, or room in two places at once (`core.*_no_overlap`). The editor shows
   them as locked with that reason. `core.completeness` stays hard; unplaced-session reporting is a
   separate output option.
4. **Minimum input.** The organization starts from a preset, values already stored elsewhere
   (working days, teaching day, break) are reused instead of re-asked, and the editor shows only rules
   that differ from the preset ("3 changes from UET Mardan preset"). Onboarding is one screen:
   choose preset → review core rules → confirm.
