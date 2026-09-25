"""FastAPI endpoints exposing the CP-SAT timetable solver as an async job.

Generation can take up to `config.time_limit_sec` (default 60s), so this
runs the solve in a background task and the client polls for status
instead of holding one HTTP request open.
"""
from __future__ import annotations

import json
import tempfile
import threading
import uuid
from pathlib import Path
from typing import Any, Literal, Optional

from fastapi import APIRouter, BackgroundTasks, HTTPException
from pydantic import BaseModel, Field

from timetable import preflight as preflight_module
from timetable import solver as solver_module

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
    departments: list[dict]
    teachers: list[dict]
    rooms: list[dict]
    batches: list[dict] = Field(max_length=14)
    sections: list[dict]
    courses: list[dict]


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
            output_path = Path(tmp) / "output.json"
            input_path.write_text(json.dumps(payload))

            # Preflight raises SystemExit(1) on hard errors via sys.exit; capture that.
            warnings: list[str] = []
            try:
                preflight_module.preflight(str(input_path))
            except SystemExit as exc:
                if exc.code:
                    _set_job(job_id, status="failed",
                              error="Preflight validation failed. Check department/course/room capacity.")
                    return

            solver_module.sys.argv = ["solver.py", str(input_path), str(output_path)]
            solver_module.main()

            result = json.loads(output_path.read_text())

        if result["status"] not in ("OPTIMAL", "FEASIBLE"):
            _set_job(
                job_id, status="completed", solver_status=result["status"],
                sessions=[], warnings=warnings,
                error="No feasible timetable was found with the given constraints. "
                      "Try relaxing room/teacher capacity or borrowing distance.",
            )
            return

        _set_job(
            job_id, status="completed", solver_status=result["status"],
            objective=result.get("objective"), wall_time=result.get("wall_time"),
            sessions=result.get("sessions", []), warnings=warnings,
        )
    except Exception as exc:  # noqa: BLE001 — surface safely to the job record, not the client stack
        _set_job(job_id, status="failed", error=f"Timetable generation failed: {exc}")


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
