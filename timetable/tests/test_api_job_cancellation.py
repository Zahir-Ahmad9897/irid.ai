"""Stop control and the service-owned student-day policy.

FR-TIMETABLE-STOP-001: an owner can stop a queued or running generation; the
job ends as failed+stopped without returning sessions, and other owners
receive 404 (INV-AUTH-001 non-disclosure).
FR-TIMETABLE-DAY-001: every active section day has at least two sessions and
consecutive sessions are at most 60 minutes apart, regardless of the
browser-proposed configuration.
"""
import pytest
from fastapi import BackgroundTasks, HTTPException
from starlette.requests import Request

from timetable import api, cancellation

OWNER = "member:tenant-a:user-1"


@pytest.fixture(autouse=True)
def isolated_jobs(monkeypatch):
    api._JOBS.clear()
    monkeypatch.setattr(api.jobs, "database_url", lambda: None)
    monkeypatch.setattr(api.preflight_module, "preflight", lambda _path: None)
    yield
    api._JOBS.clear()


def _request(owner):
    headers = [(api.OWNER_HEADER.encode(), owner.encode())] if owner else []
    return Request({"type": "http", "method": "POST", "path": "/timetable/jobs/x/cancel",
                    "headers": headers, "query_string": b""})


def _queued(job_id="job-1"):
    api._JOBS[job_id] = {"job_id": job_id, "status": "queued", "owner": OWNER}
    return job_id


def test_stop_before_start_ends_job_without_solving(monkeypatch):
    calls = []
    monkeypatch.setattr(api, "generate_home_first", lambda payload: calls.append(payload))
    job_id = _queued()

    api.cancel_job(job_id, _request(OWNER))
    api._run_job(job_id, {"config": {}})

    job = api._JOBS[job_id]
    assert calls == []
    assert job["status"] == "failed" and job["stopped"] is True
    assert not job.get("sessions")


def test_stop_during_solve_interrupts_cooperatively(monkeypatch):
    job_id = _queued()

    def solving(_payload):
        api.cancel_job(job_id, _request(OWNER))
        # CP-SAT's monitor thread consults the same probe and raises.
        assert cancellation.probe.get()() is True
        raise cancellation.GenerationStopped()

    monkeypatch.setattr(api, "prepare_snapshot", lambda payload: payload)
    monkeypatch.setattr(api, "generate_home_first", solving)
    api._run_job(job_id, {"config": {}})

    job = api._JOBS[job_id]
    assert job["status"] == "failed" and job["stopped"] is True
    assert cancellation.probe.get() is None  # probe does not leak to other jobs


def test_other_owner_cannot_stop_or_detect_a_job():
    job_id = _queued()
    with pytest.raises(HTTPException) as error:
        api.cancel_job(job_id, _request("member:tenant-b:user-9"))
    assert error.value.status_code == 404
    assert not api._JOBS[job_id].get("cancel_requested")


def test_stopping_a_finished_job_does_not_change_it():
    api._JOBS["done"] = {"job_id": "done", "status": "completed", "owner": OWNER, "sessions": [{"course": "c"}]}
    result = api.cancel_job("done", _request(OWNER))
    assert result.status == "completed" and not api._JOBS["done"].get("cancel_requested")


@pytest.mark.parametrize("config", [
    {},
    {"min_sessions_per_active_day": 1, "max_section_idle_minutes": 180,
     "constraint_modes": {"section_daily_minimum": "soft", "section_idle_gap": "off"}},
    {"min_sessions_per_active_day": "bad", "max_section_idle_minutes": None},
])
def test_student_day_policy_is_enforced_by_the_service(monkeypatch, config):
    submitted = {}
    monkeypatch.setattr(api, "_run_job", lambda _job_id, payload: submitted.update(payload))
    request = api.GenerateRequest(config=config, departments=[], teachers=[], rooms=[],
                                  batches=[], sections=[], courses=[])
    background = BackgroundTasks()
    api.generate_timetable(request, background, _request(OWNER))
    task = background.tasks[0]
    task.func(*task.args)

    stored = submitted["config"]
    assert stored["min_sessions_per_active_day"] == 2
    assert stored["max_section_idle_minutes"] == 60
    assert stored["constraint_modes"]["section_daily_minimum"] == "hard"
    assert stored["constraint_modes"]["section_idle_gap"] == "hard"


def test_browser_policy_values_cannot_override_the_rule_profile():
    # Policy is owned by the organization rule profile, not the browser:
    # neither weaker nor stricter submitted values survive.
    payload = api._apply_rules({"config": {"min_sessions_per_active_day": 3,
                                           "max_section_idle_minutes": 30},
                                "rule_profile": {"rules": {"section.max_idle_gap": {"params": {"minutes": 90}}}}})
    assert payload["config"]["min_sessions_per_active_day"] == 2
    assert payload["config"]["max_section_idle_minutes"] == 90
