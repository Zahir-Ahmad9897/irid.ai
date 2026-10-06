"""FastAPI endpoints exposing the CP-SAT timetable solver as an async job.

Generation can take up to `config.time_limit_sec` (default 60s), so this
runs the solve in a background task and the client polls for status
instead of holding one HTTP request open.
"""
from __future__ import annotations

import json
import io
import tempfile
import threading
import uuid
from contextlib import redirect_stdout
from pathlib import Path
from typing import Any, Literal, Optional

from fastapi import APIRouter, BackgroundTasks, HTTPException
from pydantic import BaseModel, Field

from timetable import preflight as preflight_module
from timetable.home_priority import generate_home_first

router = APIRouter(prefix="/timetable", tags=["timetable"])

# ---------------------------------------------------------------------------
# In-memory job store. Swap for Redis/DB if you need multi-worker deployment.
# ---------------------------------------------------------------------------
_JOBS: dict[str, dict[str, Any]] = {}
_JOBS_LOCK = threading.Lock()

JobStatus = Literal["queued", "running", "completed", "failed"]


class GenerateRequest(BaseModel):
    """Matches the shape solver.py / preflight.py already expect (input.json)."""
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


def _set_job(job_id: str, **fields: Any) -> None:
    with _JOBS_LOCK:
        _JOBS[job_id].update(fields)


def _run_job(job_id: str, payload: dict) -> None:
    _set_job(job_id, status="running")
    try:
        with tempfile.TemporaryDirectory() as tmp:
            input_path = Path(tmp) / "input.json"
            input_path.write_text(json.dumps(payload))

            # Preflight raises SystemExit(1) on hard errors via sys.exit; capture that.
            warnings: list[str] = []
            preflight_output = io.StringIO()
            try:
                with redirect_stdout(preflight_output):
                    preflight_module.preflight(str(input_path))
            except SystemExit as exc:
                if exc.code:
                    reasons = [line for line in preflight_output.getvalue().splitlines()
                               if line.startswith(('[SECTION]', '[TEACHER]', '[COURSE]', '[ROOM]', '[GLOBAL]'))
                               or 'references missing teacher' in line]
                    _set_job(job_id, status="failed",
                              error=" ".join(reasons[:5]) if reasons else
                              "Preflight validation failed. Check department/course/room capacity.")
                    return
            warnings = [line for line in preflight_output.getvalue().splitlines() if line.startswith('[CAPACITY]')]
            result = generate_home_first(payload)

        if result["status"] not in ("OPTIMAL", "FEASIBLE"):
            if result["status"] == "UNKNOWN":
                fallback_error = (
                    "Timetable search reached its time limit before finding a complete draft. "
                    "Try fewer departments, reduce optional room sharing, or retry with a different generation seed."
                )
            else:
                fallback_error = (
                    "No feasible timetable could be built. Check each semester's available weekdays, teacher workload, "
                    "room/lab sharing permissions, room capacity, and the configured teaching-day length."
                )
            _set_job(
                job_id, status="completed", solver_status=result["status"],
                sessions=[], warnings=warnings,
                error=result.get("error") or fallback_error,
            )
            return

        _set_job(
            job_id, status="completed", solver_status=result["status"],
            objective=result.get("objective"), wall_time=result.get("wall_time"),
            sessions=result.get("sessions", []), warnings=warnings,
        )
    except KeyError:
        _set_job(job_id, status="failed", error="Timetable generation failed because a course references an inactive or missing academic resource.")
    except ValueError as exc:
        _set_job(job_id, status="failed", error=str(exc))
    except Exception:  # noqa: BLE001 — never expose internal identifiers or stack details
        _set_job(job_id, status="failed", error="Timetable generation failed unexpectedly. Review the selected academic resources.")


@router.post("/generate", response_model=GenerateAccepted, status_code=202,
             summary="Start an asynchronous timetable generation job")
def generate_timetable(payload: GenerateRequest, background_tasks: BackgroundTasks) -> GenerateAccepted:
    job_id = str(uuid.uuid4())
    with _JOBS_LOCK:
        _JOBS[job_id] = {"job_id": job_id, "status": "queued"}
    background_tasks.add_task(_run_job, job_id, payload.model_dump())
    return GenerateAccepted(job_id=job_id, status="queued")


@router.get("/jobs/{job_id}", response_model=JobResult,
            summary="Poll the status/result of a timetable generation job")
def get_job(job_id: str) -> JobResult:
    with _JOBS_LOCK:
        job = _JOBS.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Timetable generation job not found.")
    return JobResult(**job)
