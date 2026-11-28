"""FastAPI endpoints exposing the CP-SAT timetable solver as an async job.

Generation can take up to `config.time_limit_sec` (default 60s), so this
runs the solve in a background task and the client polls for status
instead of holding one HTTP request open.
"""
from __future__ import annotations

import json
import io
import os
import tempfile
import threading
import time
import uuid
from copy import deepcopy
from contextlib import redirect_stdout
from pathlib import Path
from typing import Any, Literal, Optional

from fastapi import APIRouter, BackgroundTasks, HTTPException, Request
from pydantic import BaseModel, Field

from timetable import jobs, preflight as preflight_module
from timetable.cancellation import GenerationStopped, probe as cancel_probe
from timetable.home_priority import generate_home_first, prepare_snapshot
from timetable.validator import validate_solution

router = APIRouter(prefix="/timetable", tags=["timetable"])

# ---------------------------------------------------------------------------
# In-memory job store. Swap for Redis/DB if you need multi-worker deployment.
# ---------------------------------------------------------------------------
_JOBS: dict[str, dict[str, Any]] = {}
_JOBS_LOCK = threading.Lock()
JOB_RETENTION_SECONDS = int(os.getenv("TIMETABLE_JOB_RETENTION_SECONDS", "3600"))
MAX_RETAINED_JOBS = int(os.getenv("TIMETABLE_MAX_RETAINED_JOBS", "1000"))

JobStatus = Literal["queued", "running", "completed", "failed"]
MAX_GENERATION_ATTEMPTS = 3
# The trusted gateway stamps every proxied request with the authenticated
# owner (account type, tenant and user). Jobs are bound to that owner so one
# tenant can never poll another tenant's schedule, even with a leaked job id.
OWNER_HEADER = "x-timetable-owner"
# CP-SAT is CPU bound. Bound the number of simultaneously running jobs per
# process and allow one active job per owner so a single account cannot starve
# other tenants or the co-located recognition endpoints.
MAX_CONCURRENT_JOBS = max(1, int(os.getenv("TIMETABLE_MAX_CONCURRENT_JOBS", "2")))
MAX_SOLVER_WORKERS = max(1, int(os.getenv("TIMETABLE_MAX_SOLVER_WORKERS", str(min(8, os.cpu_count() or 1)))))
# Three bounded attempts share one predictable five-minute search budget. Each
# attempt receives enough time to solve every semester as its own exact CP-SAT
# subproblem. Alternative attempts change the ordering so a greedy reservation
# made by one attempt cannot be repeated indefinitely. Keep the sum at 300s.
ATTEMPT_TIME_LIMITS_SECONDS = (140, 80, 80)
# A job still marked active this long after its last update is treated as
# abandoned so it cannot block its owner's next generation forever.
JOB_STALE_SECONDS = sum(ATTEMPT_TIME_LIMITS_SECONDS) * 2 + 120
ACTIVE_STATUSES = ("queued", "running")


class GenerateRequest(BaseModel):
    """Matches the shape solver.py / preflight.py already expect (input.json)."""
    # Derived from the authenticated role and verified by the public gateway.
    # It must survive validation so org-admin pooling reaches preflight/solver.
    enforce_ownership: bool = True
    data_source: Literal["manual", "system"] = "manual"
    config: dict
    departments: list[dict] = Field(max_length=200)
    teachers: list[dict] = Field(max_length=5000)
    rooms: list[dict] = Field(max_length=5000)
    # Organization-wide generation can legitimately include every active
    # semester across all departments. Keep a bounded input without imposing
    # the former single-department limit.
    batches: list[dict] = Field(max_length=64)
    sections: list[dict] = Field(max_length=5000)
    courses: list[dict] = Field(max_length=20000)


class GenerateAccepted(BaseModel):
    job_id: str
    status: JobStatus


class JobResult(BaseModel):
    job_id: str
    status: JobStatus
    error: Optional[str] = None
    solver_status: Optional[str] = None  # OPTIMAL / FEASIBLE / INFEASIBLE / ...
    objective: Optional[float] = None
    wall_time: Optional[float] = None
    sessions: Optional[list[dict]] = None
    warnings: Optional[list[str]] = None
    attempt: Optional[int] = None
    max_attempts: Optional[int] = None
    attempt_progress: Optional[int] = None
    attempt_time_limit_seconds: Optional[int] = None
    estimated_remaining_seconds: Optional[int] = None
    diagnostics: Optional[list[dict]] = None
    stopped: Optional[bool] = None


# Student-day policy owned by the service, not the browser: a section that
# attends on a day has at least two sessions, and consecutive sessions are at
# most 60 minutes apart (the configured lunch break is not counted as idle).
MIN_SECTION_SESSIONS_PER_ACTIVE_DAY = 2
SECTION_IDLE_MINUTES_RANGE = (30, 60)


def _enforce_student_day_policy(payload: dict) -> dict:
    config = payload.setdefault("config", {})
    try:
        requested_minimum = int(config.get("min_sessions_per_active_day") or 0)
    except (TypeError, ValueError):
        requested_minimum = 0
    config["min_sessions_per_active_day"] = max(MIN_SECTION_SESSIONS_PER_ACTIVE_DAY, requested_minimum)
    low, high = SECTION_IDLE_MINUTES_RANGE
    try:
        requested_idle = int(config.get("max_section_idle_minutes"))
    except (TypeError, ValueError):
        requested_idle = high
    config["max_section_idle_minutes"] = min(high, max(low, requested_idle))
    modes = dict(config.get("constraint_modes") or {})
    modes["section_daily_minimum"] = "hard"
    modes["section_idle_gap"] = "hard"
    config["constraint_modes"] = modes
    return payload


_DIAGNOSTIC_CARDS = {
    "teacher": {
        "kind": "teacher", "title": "Review teachers and course assignments",
        "message": "Add or reassign a qualified teacher, or reduce that teacher's weekly load.",
        "path": "/administration#academic-scheduling", "editor": "teacher",
    },
    "room": {
        "kind": "room", "title": "Review rooms and labs",
        "message": "Add compatible capacity or correct room type, capacity, and sharing configuration.",
        "path": "/administration#academic-scheduling", "editor": "room",
    },
    "semester": {
        "kind": "semester", "title": "Review semesters and active days",
        "message": "Add active weekdays, extend the teaching day, or reduce the section's weekly sessions.",
        "path": "/semester-scheduling",
    },
    "course": {
        "kind": "course", "title": "Review course scheduling settings",
        "message": "Correct the course duration, weekly frequency, semester, or teacher assignment.",
        "path": "/administration#academic-scheduling", "editor": "course",
    },
}
_TAG_TO_CARD = {"TEACHER": "teacher", "ROOM": "room", "GLOBAL": "room", "SECTION": "semester",
                "COURSE": "course", "TIME": "course", "CAPACITY": "room"}
_CARD_ORDER = ("teacher", "room", "semester", "course")


def _diagnostic_kinds(reason: str) -> set[str]:
    """Route one message to repair cards.

    Tagged messages (``[TEACHER] ...``) route strictly by their tag so a
    teacher message that mentions "reassign a course" does not also produce a
    course card. Only untagged messages fall back to keyword matching.
    """
    stripped = reason.strip()
    if stripped.startswith("[") and "]" in stripped:
        card = _TAG_TO_CARD.get(stripped[1:stripped.find("]")].upper())
        return {card} if card else set()
    lowered = stripped.lower()
    kinds = set()
    if "teacher" in lowered:
        kinds.add("teacher")
    if "room" in lowered or " lab" in lowered or lowered.startswith("lab") or "capacity" in lowered:
        kinds.add("room")
    if "section" in lowered or "semester" in lowered or "active day" in lowered:
        kinds.add("semester")
    if "course" in lowered:
        kinds.add("course")
    return kinds


def _repair_diagnostics(reasons: list[str]) -> list[dict]:
    kinds: set[str] = set()
    for reason in reasons:
        kinds |= _diagnostic_kinds(reason)
    return [dict(_DIAGNOSTIC_CARDS[kind]) for kind in _CARD_ORDER if kind in kinds]


def _set_job(job_id: str, **fields: Any) -> None:
    with _JOBS_LOCK:
        _JOBS[job_id].update(fields, updated_at=time.time())


def _prune_jobs_locked(now: float) -> None:
    expired = [
        job_id for job_id, job in _JOBS.items()
        if job.get("status") in ("completed", "failed")
        and now - float(job.get("updated_at", job.get("created_at", now))) > JOB_RETENTION_SECONDS
    ]
    for job_id in expired:
        _JOBS.pop(job_id, None)
    overflow = max(0, len(_JOBS) - MAX_RETAINED_JOBS + 1)
    removable = sorted(
        ((job_id, job) for job_id, job in _JOBS.items() if job.get("status") in ("completed", "failed")),
        key=lambda item: float(item[1].get("updated_at", item[1].get("created_at", now))),
    )
    for job_id, _job in removable[:overflow]:
        _JOBS.pop(job_id, None)


def _stop_requested_probe(job_id: str, persistent: bool):
    if not persistent:
        def check() -> bool:
            with _JOBS_LOCK:
                return bool(_JOBS.get(job_id, {}).get("cancel_requested"))
        return check
    last = {"at": 0.0, "value": False}

    def check_persistent() -> bool:
        # Throttle database reads; CP-SAT's monitor polls every 0.5 s.
        now = time.monotonic()
        if not last["value"] and now - last["at"] >= 2:
            last["at"] = now
            try:
                last["value"] = jobs.cancel_requested(job_id)
            except Exception:  # noqa: BLE001 — a storage hiccup must not abort a solve
                pass
        return last["value"]
    return check_persistent


def _run_job(job_id: str, payload: dict, persist=None) -> None:
    def save(identifier, **fields):
        if persist is None:
            _set_job(identifier, **fields)
        else:
            persist(**fields)
    stop_requested = _stop_requested_probe(job_id, persist is not None)
    token = cancel_probe.set(stop_requested)
    try:
        if stop_requested():
            raise GenerationStopped()
        save(job_id, status="running")
        planning_snapshot = prepare_snapshot(payload)
        with tempfile.TemporaryDirectory() as tmp:
            input_path = Path(tmp) / "input.json"
            input_path.write_text(json.dumps(planning_snapshot))

            # Preflight raises SystemExit(1) on hard errors via sys.exit; capture that.
            warnings: list[str] = []
            preflight_output = io.StringIO()
            try:
                with redirect_stdout(preflight_output):
                    preflight_module.preflight(str(input_path))
            except SystemExit as exc:
                if exc.code:
                    reasons = [line for line in preflight_output.getvalue().splitlines()
                               if line.startswith(('[SECTION]', '[TEACHER]', '[COURSE]', '[ROOM]', '[GLOBAL]'))]
                    save(job_id, status="failed",
                              error=" ".join(reasons[:5]) if reasons else
                              "Preflight validation failed. Check department/course/room capacity.",
                              diagnostics=_repair_diagnostics(reasons))
                    return
            # Capacity that can be covered by the authorized shared pool is a
            # normal scheduling outcome, not a warning.  The frontend already
            # presents the tenant-specific home/borrowable hour comparison.
            warnings = [line for line in preflight_output.getvalue().splitlines()
                        if line.startswith('[POLICY]')]
            result = None
            validation_violations: list[str] = []
            base_seed = int(planning_snapshot.get("config", {}).get("generation_seed", 0))
            for attempt in range(1, MAX_GENERATION_ATTEMPTS + 1):
                if stop_requested():
                    raise GenerationStopped()
                attempt_payload = deepcopy(planning_snapshot)
                attempt_payload.setdefault("config", {})["generation_seed"] = base_seed + attempt - 1
                attempt_payload["config"]["generation_attempt"] = attempt
                attempt_limit = ATTEMPT_TIME_LIMITS_SECONDS[attempt - 1]
                attempt_payload["config"]["time_limit_sec"] = attempt_limit
                # The browser proposes a worker count; the service owns the CPU budget.
                try:
                    requested_workers = int(attempt_payload["config"].get("num_workers") or MAX_SOLVER_WORKERS)
                except (TypeError, ValueError):
                    requested_workers = MAX_SOLVER_WORKERS
                attempt_payload["config"]["num_workers"] = max(1, min(requested_workers, MAX_SOLVER_WORKERS))
                save(
                    job_id, attempt=attempt, max_attempts=MAX_GENERATION_ATTEMPTS,
                    attempt_progress=0, attempt_started_at=time.time(),
                    attempt_time_limit_seconds=attempt_limit,
                    estimated_remaining_seconds=sum(ATTEMPT_TIME_LIMITS_SECONDS[attempt - 1:]),
                )
                result = generate_home_first(attempt_payload)
                if result["status"] in ("OPTIMAL", "FEASIBLE"):
                    validation_violations = validate_solution(planning_snapshot, result)
                    if not validation_violations:
                        break
                    result = {
                        "status": "INVALID_SOLUTION", "sessions": [],
                        "error": "Generated draft did not satisfy the independent hard-constraint validator.",
                    }
                save(job_id, attempt_progress=100)

            assert result is not None

        if result["status"] not in ("OPTIMAL", "FEASIBLE"):
            if result["status"] == "INVALID_SOLUTION":
                fallback_error = (
                    "Generation produced an invalid draft on every attempt; no timetable was returned. "
                    + " ".join(validation_violations[:5])
                )
            elif result["status"] == "UNKNOWN":
                fallback_error = (
                    "Timetable search reached its time limit before finding a complete draft. "
                    "Try fewer departments, reduce optional room sharing, or retry with a different generation seed."
                )
            else:
                fallback_error = (
                    "No feasible timetable could be built. Check each semester's available weekdays, teacher workload, "
                    "room/lab sharing permissions, room capacity, and the configured teaching-day length."
                )
            final_error = fallback_error if result["status"] == "INVALID_SOLUTION" else result.get("error") or fallback_error
            save(
                job_id, status="completed", solver_status=result["status"],
                sessions=[], warnings=warnings,
                attempt_progress=100, estimated_remaining_seconds=0,
                diagnostics=result.get("diagnostics") or _repair_diagnostics(validation_violations or [final_error]),
                error=final_error,
            )
            return

        unsatisfied_preferences = sum(
            session.get("preference_satisfied") is False for session in result.get("sessions", [])
        )
        configured_preferences = sum(
            session.get("preference_satisfied") is not None for session in result.get("sessions", [])
        )
        if (result.get("optimization_status")
                and result.get("optimization_status") != "SKIPPED_LARGE_SNAPSHOT"):
            warnings.append(
                "[OPTIMIZATION] All required sessions and hard constraints passed, but optional preference "
                "optimization reached its time limit. Generate again only if you want a different draft."
            )
        if "section_idle_gap" in result.get("relaxed_constraints", []):
            idle_minutes = planning_snapshot.get("config", {}).get("max_section_idle_minutes")
            idle_description = (f"{idle_minutes}-minute" if idle_minutes is not None else "configured")
            warnings.append(
                f"[COMPACTNESS] All required sessions and hard constraints passed. The {idle_description} "
                "student idle-gap preference was relaxed for this large schedule; review long same-day gaps "
                "before applying."
            )
        if unsatisfied_preferences:
            warnings.append(
                f"[PREFERENCE] {unsatisfied_preferences} of {configured_preferences} session preference(s) "
                "fall outside the preferred window in this draft."
            )
        save(
            job_id, status="completed", solver_status=result["status"],
            objective=result.get("objective"), wall_time=result.get("wall_time"),
            sessions=result.get("sessions", []), warnings=warnings,
            attempt_progress=100, estimated_remaining_seconds=0,
        )
    except GenerationStopped:
        save(job_id, status="failed", stopped=True, error=jobs.STOPPED_MESSAGE,
             attempt_progress=100, estimated_remaining_seconds=0)
    except KeyError:
        message = "Timetable generation failed because a course references an inactive or missing academic resource."
        save(job_id, status="failed", error=message, diagnostics=_repair_diagnostics([message]))
    except ValueError as exc:
        save(job_id, status="failed", error=str(exc), diagnostics=_repair_diagnostics([str(exc)]))
    except Exception:  # noqa: BLE001 — never expose internal identifiers or stack details
        save(job_id, status="failed", error="Timetable generation failed unexpectedly. Review the selected academic resources.")
    finally:
        cancel_probe.reset(token)


def _owner_key(request: Request) -> Optional[str]:
    value = request.headers.get(OWNER_HEADER, "").strip()
    return value or None


def _expire_stale_jobs_locked(now: float) -> None:
    for job in _JOBS.values():
        if job.get("status") in ACTIVE_STATUSES and now - float(job.get("updated_at", now)) > JOB_STALE_SECONDS:
            job.update(status="failed", updated_at=now,
                       error="Timetable generation stopped responding and was abandoned. Generate again.")


@router.post("/generate", response_model=GenerateAccepted, status_code=202,
             summary="Start an asynchronous timetable generation job")
def generate_timetable(payload: GenerateRequest, background_tasks: BackgroundTasks, request: Request) -> GenerateAccepted:
    owner = _owner_key(request)
    job_payload = _enforce_student_day_policy(payload.model_dump())
    if jobs.database_url():
        identifier = jobs.submit(owner, request.headers.get("idempotency-key"), job_payload,
                                 MAX_CONCURRENT_JOBS, JOB_RETENTION_SECONDS, MAX_RETAINED_JOBS)
        return GenerateAccepted(job_id=identifier, status="queued")
    job_id = str(uuid.uuid4())
    with _JOBS_LOCK:
        now = time.time()
        _expire_stale_jobs_locked(now)
        _prune_jobs_locked(now)
        active = [job for job in _JOBS.values() if job.get("status") in ACTIVE_STATUSES]
        if owner and any(job.get("owner") == owner for job in active):
            raise HTTPException(
                status_code=429,
                detail="A timetable generation is already running for your account. Wait for it to finish "
                       "or return to the page that started it before generating again.",
            )
        if len(active) >= MAX_CONCURRENT_JOBS:
            raise HTTPException(
                status_code=429,
                detail="The timetable service is busy with other generations. Try again in a minute.",
                headers={"Retry-After": "60"},
            )
        _JOBS[job_id] = {"job_id": job_id, "status": "queued", "owner": owner, "created_at": now, "updated_at": now}
    background_tasks.add_task(_run_job, job_id, job_payload)
    return GenerateAccepted(job_id=job_id, status="queued")


@router.get("/jobs/{job_id}", response_model=JobResult,
            summary="Poll the status/result of a timetable generation job")
def get_job(job_id: str, request: Request) -> JobResult:
    if jobs.database_url():
        job = jobs.read(job_id, _owner_key(request))
    else:
        with _JOBS_LOCK:
            _expire_stale_jobs_locked(time.time())
            stored = _JOBS.get(job_id)
            job = dict(stored) if stored else None
    # A job belongs to the owner that created it. Another owner receives the
    # same 404 as an unknown id so job existence is not disclosed across tenants.
    if not job or (job.get("owner") and job.get("owner") != _owner_key(request)):
        raise HTTPException(status_code=404, detail="Timetable generation job not found.")
    if job.get("status") == "running" and job.get("attempt_started_at"):
        limit = max(1, int(job.get("attempt_time_limit_seconds") or ATTEMPT_TIME_LIMITS_SECONDS[0]))
        elapsed = max(0, time.time() - float(job["attempt_started_at"]))
        job["attempt_progress"] = min(95, int(elapsed * 100 / limit))
        attempt_index = max(0, int(job.get("attempt") or 1) - 1)
        later_budget = sum(ATTEMPT_TIME_LIMITS_SECONDS[attempt_index + 1:])
        job["estimated_remaining_seconds"] = max(0, int(limit - elapsed)) + later_budget
    return JobResult(**job)


@router.post("/jobs/{job_id}/cancel", response_model=JobResult,
             summary="Stop a queued or running timetable generation job")
def cancel_job(job_id: str, request: Request) -> JobResult:
    owner = _owner_key(request)
    if jobs.database_url():
        job = jobs.cancel(job_id, owner)
    else:
        with _JOBS_LOCK:
            stored = _JOBS.get(job_id)
            if stored and (not stored.get("owner") or stored.get("owner") == owner)                     and stored.get("status") in ACTIVE_STATUSES:
                # The worker observes the flag at its next cooperative check
                # (before an attempt, or within ~0.5 s inside CP-SAT).
                stored.update(cancel_requested=True, updated_at=time.time())
            job = dict(stored) if stored else None
    # Same non-disclosure rule as polling: other owners see an unknown job.
    if not job or (job.get("owner") and job.get("owner") != owner):
        raise HTTPException(status_code=404, detail="Timetable generation job not found.")
    return JobResult(**job)
