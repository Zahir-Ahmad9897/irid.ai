"""Tenant isolation and abuse bounds for the asynchronous job API.

FR-TIMETABLE-CONSTRAINT-005 (SaaS resource bounds) and INV-AUTH-001: the
trusted gateway stamps each request with an owner key; the solver binds every
job to that owner and refuses to disclose other owners' jobs.
"""
import pytest
from fastapi import BackgroundTasks, HTTPException
from starlette.requests import Request

from timetable import api

_REAL_RUN_JOB = api._run_job


@pytest.fixture(autouse=True)
def isolated_jobs(monkeypatch):
    api._JOBS.clear()
    # These tests exercise the in-memory development backend deliberately.
    # A DATABASE_URL inherited from backend tests must not switch their backend.
    monkeypatch.setattr(api.jobs, 'database_url', lambda: None)
    # Keep jobs queued so the tests observe the active-job bookkeeping.
    monkeypatch.setattr(api, "_run_job", lambda _job_id, _payload: None)
    yield
    api._JOBS.clear()


def _request(owner: str | None = None) -> Request:
    headers = [(api.OWNER_HEADER.encode(), owner.encode())] if owner else []
    return Request({"type": "http", "method": "GET", "path": "/timetable/jobs/x", "headers": headers, "query_string": b""})


def _payload() -> api.GenerateRequest:
    return api.GenerateRequest(config={}, departments=[], teachers=[], rooms=[], batches=[], sections=[], courses=[])


def _generate(owner: str | None):
    return api.generate_timetable(_payload(), BackgroundTasks(), _request(owner))


def test_job_is_only_visible_to_the_owner_that_created_it():
    accepted = _generate("member:tenant-a:user-1")
    assert accepted.status == "queued"

    assert api.get_job(accepted.job_id, _request("member:tenant-a:user-1")).status == "queued"
    with pytest.raises(HTTPException) as other:
        api.get_job(accepted.job_id, _request("member:tenant-b:user-2"))
    assert other.value.status_code == 404
    assert other.value.detail == "Timetable generation job not found."
    with pytest.raises(HTTPException) as anonymous:
        api.get_job(accepted.job_id, _request(None))
    assert anonymous.value.status_code == 404


def test_job_response_never_exposes_the_owner_key():
    accepted = _generate("member:tenant-a:user-1")
    body = api.get_job(accepted.job_id, _request("member:tenant-a:user-1")).model_dump()
    assert "owner" not in body


def test_one_active_generation_per_owner():
    _generate("member:tenant-a:user-1")
    with pytest.raises(HTTPException) as second:
        _generate("member:tenant-a:user-1")
    assert second.value.status_code == 429
    assert "already running" in second.value.detail


def test_global_concurrency_cap_returns_retry_after(monkeypatch):
    monkeypatch.setattr(api, "MAX_CONCURRENT_JOBS", 1)
    _generate("member:tenant-a:user-1")
    with pytest.raises(HTTPException) as busy:
        _generate("member:tenant-b:user-2")
    assert busy.value.status_code == 429
    assert busy.value.headers["Retry-After"] == "60"
    assert "busy" in busy.value.detail


def test_abandoned_job_is_expired_and_does_not_block_its_owner():
    accepted = _generate("member:tenant-a:user-1")
    api._JOBS[accepted.job_id]["updated_at"] -= api.JOB_STALE_SECONDS + 1

    assert _generate("member:tenant-a:user-1").status == "queued"
    expired = api.get_job(accepted.job_id, _request("member:tenant-a:user-1"))
    assert expired.status == "failed"
    assert "Generate again" in expired.error


def test_tagged_messages_route_only_to_their_own_repair_card():
    diagnostics = api._repair_diagnostics([
        "[TEACHER] Dr Busy is assigned 12 hours per week. Reassign one or more courses or raise the limit.",
    ])
    assert [item["kind"] for item in diagnostics] == ["teacher"]

    diagnostics = api._repair_diagnostics(["[SECTION] Section A needs 42 hours but its days provide 35. Reduce course sessions."])
    assert [item["kind"] for item in diagnostics] == ["semester"]


def test_untagged_messages_fall_back_to_keyword_routing():
    diagnostics = api._repair_diagnostics(["No owned or explicitly shared room matches a course."])
    assert {item["kind"] for item in diagnostics} == {"room", "course"}


def test_solver_worker_count_is_bounded_by_the_service(monkeypatch):
    monkeypatch.setattr(api, "prepare_snapshot", lambda payload: payload)
    monkeypatch.setattr(api, "validate_solution", lambda _payload, _result: [])
    monkeypatch.setattr(api.preflight_module, "preflight", lambda _path: None)
    monkeypatch.setattr(api, "MAX_SOLVER_WORKERS", 2)
    seen = []
    monkeypatch.setattr(api, "generate_home_first", lambda payload: seen.append(payload["config"]["num_workers"]) or {
        "status": "OPTIMAL", "sessions": [{"course": "c"}], "objective": 0, "wall_time": 0.01,
    })
    api._JOBS["workers"] = {"job_id": "workers", "status": "queued"}
    _REAL_RUN_JOB("workers", {"config": {"num_workers": 64}})
    assert seen == [2]
