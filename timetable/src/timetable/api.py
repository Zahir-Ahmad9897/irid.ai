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

from fastapi import APIRouter, BackgroundTasks, HTTPException, Request, Response
from pydantic import BaseModel, Field

from timetable import jobs, preflight as preflight_module
from timetable.cancellation import GenerationStopped, probe as cancel_probe
from timetable.home_priority import generate_home_first, prepare_snapshot
from timetable.stability import generate_minimal_change, stability_report
from timetable.rules import RuleProfileError, apply_rule_profile, normalize_profile, public_catalog
from timetable.validator import validate_solution

router = APIRouter(prefix="/timetable", tags=["timetable"])

# ---------------------------------------------------------------------------
# In-memory job store. Swap for Redis/DB if you need multi-worker deployment.
# ---------------------------------------------------------------------------
_JOBS: dict[str, dict[str, Any]] = {}
_JOBS_LOCK = threading.Lock()
# Development fallback for timetable_drafts, keyed by (owner, data source).
_DRAFTS: dict[tuple[str, str], dict[str, Any]] = {}
JOB_RETENTION_SECONDS = int(os.getenv("TIMETABLE_JOB_RETENTION_SECONDS", "3600"))
MAX_RETAINED_JOBS = int(os.getenv("TIMETABLE_MAX_RETAINED_JOBS", "1000"))

JobStatus = Literal["queued", "running", "completed", "failed"]
# Attempts run until one succeeds, the search time limit is reached, or this
# cap. Each attempt uses a different scheduling order (seed), so a greedy
# reservation that trapped one attempt is not repeated.
MAX_GENERATION_ATTEMPTS = 6
# Less than this much search time left is not worth starting another attempt.
MIN_ATTEMPT_SECONDS = 10
# The trusted gateway stamps every proxied request with the authenticated
# owner (account type, tenant and user). Jobs are bound to that owner so one
# tenant can never poll another tenant's schedule, even with a leaked job id.
OWNER_HEADER = "x-timetable-owner"
# CP-SAT is CPU bound. Bound the number of simultaneously running jobs per
# process and allow one active job per owner so a single account cannot starve
# other tenants or the co-located recognition endpoints.
MAX_CONCURRENT_JOBS = max(1, int(os.getenv("TIMETABLE_MAX_CONCURRENT_JOBS", "2")))
MAX_SOLVER_WORKERS = max(1, int(os.getenv("TIMETABLE_MAX_SOLVER_WORKERS", str(min(8, os.cpu_count() or 1)))))
# FR-TIMETABLE-QUEUE-001. Jobs beyond the running ones wait in a first-in,
# first-out queue, up to this many queued plus running jobs for the service.
MAX_QUEUED_JOBS = max(1, int(os.getenv("TIMETABLE_MAX_QUEUED_JOBS", "25")))
# Active (queued plus running) jobs one organization may hold, so a tenant with
# many administrators cannot fill the queue ahead of other tenants.
MAX_JOBS_PER_ORGANIZATION = max(1, int(os.getenv("TIMETABLE_MAX_JOBS_PER_ORGANIZATION", "2")))
# Solver threads started inside the API process. Set 0 when dedicated
# ``python -m timetable.worker`` processes do all solving.
EMBEDDED_WORKERS = max(0, int(os.getenv("TIMETABLE_EMBEDDED_WORKERS", str(MAX_CONCURRENT_JOBS))))
# A worker renews its job lease every third of this period while it runs. If
# the worker dies, another worker reclaims the job after at most this long.
JOB_LEASE_SECONDS = max(15, int(os.getenv("TIMETABLE_JOB_LEASE_SECONDS", "90")))
# Planned split of the search time between the first three attempts (200:50:50).
# Time an attempt does not use rolls over: each attempt receives its share of
# the time still remaining, and from the third attempt on an attempt may use
# everything that is left. The whole job stops at the search time limit.
# The first attempt gets two thirds: one complete semester-by-semester pass of
# a 378-session organization took ~190 s on a 4-thread laptop, more than the
# former 140 s share of the default 5-minute limit.
ATTEMPT_TIME_LIMITS_SECONDS = (200, 50, 50)
# Administrators choose the total search time: 5 (default) to 60 minutes in
# 5-minute steps.
SEARCH_BUDGET_MINUTES = tuple(range(5, 61, 5))
DEFAULT_SEARCH_BUDGET_MINUTES = 5


def search_budget_minutes(config: dict) -> int:
    try:
        minutes = int(config.get("search_budget_minutes") or DEFAULT_SEARCH_BUDGET_MINUTES)
    except (TypeError, ValueError):
        minutes = DEFAULT_SEARCH_BUDGET_MINUTES
    return minutes if minutes in SEARCH_BUDGET_MINUTES else DEFAULT_SEARCH_BUDGET_MINUTES


def attempt_time_limits(minutes: int) -> tuple[int, ...]:
    """Planned limits when every attempt uses its full share (no rollover)."""
    scale = minutes * 60 / sum(ATTEMPT_TIME_LIMITS_SECONDS)
    return tuple(max(1, round(limit * scale)) for limit in ATTEMPT_TIME_LIMITS_SECONDS)


def attempt_time_limit(attempt: int, remaining_seconds: float) -> float:
    """This attempt's share of the time still remaining (unused time rolls over)."""
    shares = ATTEMPT_TIME_LIMITS_SECONDS[min(attempt, len(ATTEMPT_TIME_LIMITS_SECONDS)) - 1:]
    return max(1.0, remaining_seconds * shares[0] / sum(shares))


# A job still marked active this long after its last update is treated as
# abandoned so it cannot block its owner's next generation forever.
JOB_STALE_SECONDS = max(SEARCH_BUDGET_MINUTES) * 60 * 2 + 120
ACTIVE_STATUSES = ("queued", "running")


class GenerateRequest(BaseModel):
    """Matches the shape solver.py / preflight.py already expect (input.json)."""
    # Derived from the authenticated role and verified by the public gateway.
    # It must survive validation so org-admin pooling reaches preflight/solver.
    enforce_ownership: bool = True
    data_source: Literal["manual", "system"] = "manual"
    # Organization rule profile, attached by the gateway from PostgreSQL.
    rule_profile: Optional[dict] = None
    # FR-TIMETABLE-STABILITY-001: "minimal" keeps the live timetable where it
    # can. The gateway attaches the live entries from PostgreSQL.
    change_policy: Literal["full", "minimal"] = "full"
    reference_sessions: Optional[list[dict]] = Field(default=None, max_length=20000)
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
    # Whole-job search progress (0-100) against the chosen search time limit.
    progress: Optional[int] = None
    search_budget_seconds: Optional[int] = None
    estimated_remaining_seconds: Optional[int] = None
    timed_out: Optional[bool] = None
    # False only when the result could not be stored as the owner's draft.
    draft_saved: Optional[bool] = None
    # While queued: 1 means this job runs next when a solver is free.
    queue_position: Optional[int] = None
    # FR-TIMETABLE-QUALITY-001: counts before and after the semester improvement pass.
    quality: Optional[dict] = None
    # FR-TIMETABLE-STABILITY-001: classes kept, moved and added against the live timetable.
    stability: Optional[dict] = None


DraftSource = Literal["manual", "system"]
# Generous bound for one generated timetable (MAX_EXPANDED_SESSIONS is 2500).
MAX_DRAFT_ROWS = 5000


class DraftResult(BaseModel):
    """The owner's latest generated timetable, kept until they delete it."""
    job_id: str
    data_source: DraftSource
    snapshot: dict
    sessions: list[dict]
    warnings: list[str] = Field(default_factory=list)
    edited_rows: Optional[list[dict]] = None
    applied: bool = False
    updated_at: float


class DraftChange(BaseModel):
    job_id: uuid.UUID
    edited_rows: Optional[list[dict]] = Field(default=None, max_length=MAX_DRAFT_ROWS)
    applied: bool = False
    # Only used to import a timetable that was saved in the browser before
    # server-side drafts existed; an existing draft keeps its own result.
    snapshot: Optional[dict] = None
    sessions: Optional[list[dict]] = Field(default=None, max_length=MAX_DRAFT_ROWS)
    warnings: list[str] = Field(default_factory=list, max_length=500)
    diagnostics: Optional[list[dict]] = None
    stopped: Optional[bool] = None


class RuleProfileRequest(BaseModel):
    profile: Optional[dict] = None


@router.get("/rules/catalog", summary="Timetable rule catalog and presets")
def rule_catalog() -> dict:
    return public_catalog()


@router.post("/rules/validate", summary="Validate and normalize a timetable rule profile")
def validate_rule_profile(request: RuleProfileRequest) -> dict:
    try:
        profile = normalize_profile(request.profile)
    except RuleProfileError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None
    return {"profile": profile, "changes": len(profile["rules"])}


def _apply_rules(payload: dict) -> dict:
    """Replace every catalog-governed policy value with the organization profile.

    The gateway supplies ``rule_profile`` from PostgreSQL (or ``None`` for the
    default preset); browser-submitted policy values are overwritten here.
    """
    try:
        return apply_rule_profile(payload, payload.get("rule_profile"))
    except RuleProfileError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None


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


def _timeout_message(minutes: int, detail: Optional[str]) -> str:
    message = (
        f"Timed out: the {minutes}-minute search limit was reached before a complete timetable was found, "
        "so generation stopped. This does not mean the timetable is impossible. Choose a longer search time, "
        "or relax a strict rule such as the student idle-gap or daily-minimum rule, and generate again."
    )
    return f"{message} Details: {detail}" if detail else message


def _save_memory_draft(job_id: str, payload: dict, sessions: list, warnings: list) -> None:
    """In-memory (development) counterpart of jobs.update's draft upsert."""
    with _JOBS_LOCK:
        owner = _JOBS.get(job_id, {}).get("owner")
        if not owner:
            return
        source = "system" if payload.get("data_source") == "system" else "manual"
        snapshot = {key: value for key, value in payload.items() if key not in ("rule_profile", "reference_sessions")}
        _DRAFTS[(owner, source)] = {
            "job_id": job_id, "data_source": source, "snapshot": snapshot, "sessions": sessions,
            "warnings": warnings, "edited_rows": None, "applied": False, "updated_at": time.time(),
        }


def _run_job(job_id: str, payload: dict, persist=None) -> None:
    def save(identifier, **fields):
        if persist is None:
            _set_job(identifier, **fields)
        else:
            persist(**fields)
    stop_requested = _stop_requested_probe(job_id, persist is not None)
    # The chosen search time limit is a hard stop for the whole job: when it
    # passes, CP-SAT is interrupted (within ~0.5 s) and the job ends as timed out.
    deadline = {"at": None}

    def timed_out() -> bool:
        return deadline["at"] is not None and time.monotonic() >= deadline["at"]

    token = cancel_probe.set(lambda: stop_requested() or timed_out())
    budget_minutes = search_budget_minutes((payload or {}).get("config") or {})
    last_error: dict[str, Optional[str]] = {"text": None}
    try:
        if stop_requested():
            raise GenerationStopped()
        search_seconds = budget_minutes * 60
        deadline["at"] = time.monotonic() + search_seconds
        save(job_id, status="running", search_started_at=time.time(), search_budget_seconds=search_seconds)
        planning_snapshot = prepare_snapshot(payload)
        # The live timetable is an input to minimal-change generation only;
        # it is not part of the snapshot that is validated or stored.
        reference_rows = planning_snapshot.pop("reference_sessions", None) or []
        minimal_change = planning_snapshot.get("change_policy") == "minimal"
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
            attempt = 0
            while attempt < MAX_GENERATION_ATTEMPTS:
                if stop_requested():
                    raise GenerationStopped()
                remaining = deadline["at"] - time.monotonic()
                if attempt and remaining < MIN_ATTEMPT_SECONDS:
                    break
                attempt += 1
                attempt_payload = deepcopy(planning_snapshot)
                attempt_payload.setdefault("config", {})["generation_seed"] = base_seed + attempt - 1
                attempt_payload["config"]["generation_attempt"] = attempt
                attempt_limit = attempt_time_limit(attempt, remaining)
                attempt_payload["config"]["time_limit_sec"] = attempt_limit
                # The browser proposes a worker count; the service owns the CPU budget.
                try:
                    requested_workers = int(attempt_payload["config"].get("num_workers") or MAX_SOLVER_WORKERS)
                except (TypeError, ValueError):
                    requested_workers = MAX_SOLVER_WORKERS
                attempt_payload["config"]["num_workers"] = max(1, min(requested_workers, MAX_SOLVER_WORKERS))
                save(job_id, attempt=attempt, max_attempts=MAX_GENERATION_ATTEMPTS,
                     attempt_started_at=time.time(), attempt_time_limit_seconds=int(attempt_limit))
                # Later attempts are ordinary full generations.
                result = (generate_minimal_change(attempt_payload, reference_rows)
                          if attempt == 1 and minimal_change and reference_rows
                          else generate_home_first(attempt_payload))
                if result["status"] in ("OPTIMAL", "FEASIBLE"):
                    validation_violations = validate_solution(planning_snapshot, result)
                    if not validation_violations:
                        break
                    result = {
                        "status": "INVALID_SOLUTION", "sessions": [],
                        "error": "Generated draft did not satisfy the independent hard-constraint validator.",
                    }
                last_error["text"] = result.get("error")
                # A semester that cannot be placed even with nothing else
                # scheduled cannot be fixed by another order: stop early.
                if result.get("proven_infeasible"):
                    break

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
            ran_out = deadline["at"] - time.monotonic() < MIN_ATTEMPT_SECONDS
            timed_out_now = result["status"] == "UNKNOWN" or (ran_out and not result.get("proven_infeasible"))
            if timed_out_now:
                final_error = _timeout_message(budget_minutes, final_error)
            save(
                job_id, status="completed", solver_status=result["status"],
                sessions=[], warnings=warnings, timed_out=timed_out_now,
                progress=100, estimated_remaining_seconds=0,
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
        if result.get("optimization_status") not in (None, "SKIPPED_LARGE_SNAPSHOT", "SEMESTER_IMPROVEMENT"):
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
        sessions = result.get("sessions", [])
        stability = None
        if minimal_change:
            stability = (stability_report(planning_snapshot, reference_rows, sessions,
                                          result.get("stability_tier", "full"))
                         if reference_rows else {"tier": "none", "live_classes": 0})
        save(
            job_id, status="completed", solver_status=result["status"],
            objective=result.get("objective"), wall_time=result.get("wall_time"),
            sessions=sessions, warnings=warnings, quality=result.get("quality"), stability=stability,
            progress=100, estimated_remaining_seconds=0,
        )
        if persist is None and sessions:
            _save_memory_draft(job_id, payload, sessions, warnings)
    except GenerationStopped:
        if timed_out() and not stop_requested():
            message = _timeout_message(budget_minutes, last_error["text"])
            save(job_id, status="completed", solver_status="UNKNOWN", sessions=[], warnings=[], timed_out=True,
                 progress=100, estimated_remaining_seconds=0, error=message,
                 diagnostics=_repair_diagnostics([message]))
        else:
            save(job_id, status="failed", stopped=True, error=jobs.STOPPED_MESSAGE,
                 progress=100, estimated_remaining_seconds=0)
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
    job_payload = _apply_rules(payload.model_dump())
    if jobs.database_url():
        identifier = jobs.submit(owner, request.headers.get("idempotency-key"), job_payload,
                                 MAX_QUEUED_JOBS, JOB_RETENTION_SECONDS, MAX_RETAINED_JOBS,
                                 tenant_limit=MAX_JOBS_PER_ORGANIZATION)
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
    if job.get("status") == "running" and job.get("search_started_at"):
        # Progress is measured against the whole search time limit, which is
        # also the job's hard stop, so "time left" is never an underestimate.
        total = max(1.0, float(job.get("search_budget_seconds") or DEFAULT_SEARCH_BUDGET_MINUTES * 60))
        elapsed = max(0.0, time.time() - float(job["search_started_at"]))
        job["progress"] = min(99, int(elapsed * 100 / total))
        job["estimated_remaining_seconds"] = max(0, int(total - elapsed))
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


# ---------------------------------------------------------------------------
# Saved timetable drafts (FR-TIMETABLE-DRAFT-001): the latest successful
# generation per owner and data source stays available until its owner deletes
# it. Drafts are scoped by the gateway-stamped owner key, like jobs.
# ---------------------------------------------------------------------------
DRAFT_NOT_FOUND = "No saved timetable."
DRAFT_CONFLICT = ("A newer timetable was generated in another tab or device. "
                  "Reload this page to see it before changing it.")


def _draft_owner(request: Request) -> str:
    owner = _owner_key(request)
    if not owner:
        raise HTTPException(status_code=403, detail="Saved timetables require an authenticated owner.")
    return owner


@router.get("/drafts/{data_source}", response_model=DraftResult,
            summary="The owner's saved generated timetable for one data source")
def get_draft(data_source: DraftSource, request: Request) -> DraftResult:
    owner = _draft_owner(request)
    if jobs.database_url():
        draft = jobs.read_draft(owner, data_source)
    else:
        with _JOBS_LOCK:
            stored = _DRAFTS.get((owner, data_source))
            draft = deepcopy(stored) if stored else None
    if not draft:
        raise HTTPException(status_code=404, detail=DRAFT_NOT_FOUND)
    return DraftResult(**draft)


@router.put("/drafts/{data_source}", response_model=DraftResult,
            summary="Save edits/applied state, or import a browser-saved timetable")
def save_draft(data_source: DraftSource, change: DraftChange, request: Request) -> DraftResult:
    owner = _draft_owner(request)
    values = {
        "job_id": str(change.job_id), "edited_rows": change.edited_rows, "applied": change.applied,
        "snapshot": change.snapshot, "sessions": change.sessions, "warnings": change.warnings,
    }
    if jobs.database_url():
        current = jobs.read_draft(owner, data_source)
        if not current and not (change.snapshot and change.sessions):
            raise HTTPException(status_code=404, detail=DRAFT_NOT_FOUND)
        draft, conflict = jobs.save_draft(owner, data_source, values)
    else:
        with _JOBS_LOCK:
            current = _DRAFTS.get((owner, data_source))
            conflict = bool(current and current["job_id"] != values["job_id"])
            if not current and not (change.snapshot and change.sessions):
                raise HTTPException(status_code=404, detail=DRAFT_NOT_FOUND)
            if not conflict:
                base = current or {
                    "job_id": values["job_id"], "data_source": data_source, "snapshot": change.snapshot,
                    "sessions": change.sessions, "warnings": change.warnings,
                }
                _DRAFTS[(owner, data_source)] = {**base, "edited_rows": change.edited_rows,
                                                 "applied": change.applied, "updated_at": time.time()}
            draft = deepcopy(_DRAFTS.get((owner, data_source)))
    if conflict:
        raise HTTPException(status_code=409, detail=DRAFT_CONFLICT)
    return DraftResult(**draft)


@router.delete("/drafts/{data_source}", status_code=204,
               summary="Delete the owner's saved timetable (idempotent)")
def delete_draft(data_source: DraftSource, request: Request, job_id: Optional[uuid.UUID] = None) -> Response:
    owner = _draft_owner(request)
    expected = str(job_id) if job_id else None
    if jobs.database_url():
        deleted = jobs.delete_draft(owner, data_source, expected)
    else:
        with _JOBS_LOCK:
            current = _DRAFTS.get((owner, data_source))
            deleted = not (current and expected and current["job_id"] != expected)
            if deleted:
                _DRAFTS.pop((owner, data_source), None)
    if not deleted:
        raise HTTPException(status_code=409, detail=DRAFT_CONFLICT)
    return Response(status_code=204)
