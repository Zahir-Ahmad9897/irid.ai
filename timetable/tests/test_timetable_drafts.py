"""FR-TIMETABLE-DRAFT-001: a generated timetable stays until its owner deletes it.

The latest successful generation per owner and data source is saved by the
service itself when the job completes (so a closed browser loses nothing), is
visible only to that owner, survives failed newer generations, and is removed
only by an explicit delete.
"""
import os
import uuid

import pytest
from fastapi import HTTPException
from starlette.requests import Request

from timetable import api, jobs

OWNER = "member:tenant-a:user-1"
OTHER = "member:tenant-b:user-2"


def _request(owner):
    headers = [(api.OWNER_HEADER.encode(), owner.encode())] if owner else []
    return Request({"type": "http", "method": "GET", "path": "/timetable/drafts/system",
                    "headers": headers, "query_string": b""})


def _payload(**extra):
    return {"data_source": "system", "rule_profile": {"preset": "uet-mardan"},
            "config": {"day_start_time": "08:00"}, "courses": [{"id": "c1"}], **extra}


@pytest.fixture()
def memory(monkeypatch):
    api._JOBS.clear()
    api._DRAFTS.clear()
    monkeypatch.setattr(api.jobs, "database_url", lambda: None)
    monkeypatch.setattr(api, "prepare_snapshot", lambda payload: payload)
    monkeypatch.setattr(api, "validate_solution", lambda _payload, _result: [])
    monkeypatch.setattr(api.preflight_module, "preflight", lambda _path: None)
    yield
    api._JOBS.clear()
    api._DRAFTS.clear()


def _finish(job_id, owner, outcome, payload=None):
    api._JOBS[job_id] = {"job_id": job_id, "status": "queued", "owner": owner}
    original = api.generate_home_first
    api.generate_home_first = lambda _payload: outcome
    try:
        api._run_job(job_id, payload or _payload())
    finally:
        api.generate_home_first = original


def test_successful_job_saves_the_draft_without_the_rule_profile(memory):
    job_id = str(uuid.uuid4())
    _finish(job_id, OWNER, {"status": "FEASIBLE", "sessions": [{"course": "c1"}]})

    draft = api.get_draft("system", _request(OWNER))

    assert draft.job_id == job_id and draft.sessions == [{"course": "c1"}]
    assert draft.snapshot["courses"] == [{"id": "c1"}]
    assert "rule_profile" not in draft.snapshot
    assert draft.edited_rows is None and draft.applied is False


def test_draft_is_private_to_its_owner_and_data_source(memory):
    _finish(str(uuid.uuid4()), OWNER, {"status": "FEASIBLE", "sessions": [{"course": "c1"}]})

    for owner, source in ((OTHER, "system"), (OWNER, "manual")):
        with pytest.raises(HTTPException) as missing:
            api.get_draft(source, _request(owner))
        assert missing.value.status_code == 404
    with pytest.raises(HTTPException) as anonymous:
        api.get_draft("system", _request(None))
    assert anonymous.value.status_code == 403


def test_failed_or_timed_out_generation_keeps_the_saved_draft(memory):
    first = str(uuid.uuid4())
    _finish(first, OWNER, {"status": "FEASIBLE", "sessions": [{"course": "c1"}]})
    _finish(str(uuid.uuid4()), OWNER, {"status": "UNKNOWN", "sessions": []})
    _finish(str(uuid.uuid4()), OWNER, {"status": "INFEASIBLE", "sessions": [], "proven_infeasible": True})

    assert api.get_draft("system", _request(OWNER)).job_id == first


def test_edits_and_applied_state_are_saved_and_a_stale_tab_conflicts(memory):
    job_id = str(uuid.uuid4())
    _finish(job_id, OWNER, {"status": "FEASIBLE", "sessions": [{"course": "c1"}]})

    saved = api.save_draft("system", api.DraftChange(job_id=job_id, edited_rows=[{"day": "Tuesday"}], applied=True),
                           _request(OWNER))
    assert saved.edited_rows == [{"day": "Tuesday"}] and saved.applied is True

    newer = str(uuid.uuid4())
    _finish(newer, OWNER, {"status": "FEASIBLE", "sessions": [{"course": "c2"}]})
    replaced = api.get_draft("system", _request(OWNER))
    assert replaced.job_id == newer and replaced.edited_rows is None and replaced.applied is False
    with pytest.raises(HTTPException) as stale:
        api.save_draft("system", api.DraftChange(job_id=job_id, edited_rows=[]), _request(OWNER))
    assert stale.value.status_code == 409


def test_browser_only_timetable_can_be_imported_once(memory):
    job_id = str(uuid.uuid4())
    with pytest.raises(HTTPException) as nothing:
        api.save_draft("system", api.DraftChange(job_id=job_id), _request(OWNER))
    assert nothing.value.status_code == 404

    imported = api.save_draft("system", api.DraftChange(
        job_id=job_id, snapshot={"courses": []}, sessions=[{"course": "c1"}], warnings=["[PREFERENCE] x"]),
        _request(OWNER))

    assert imported.job_id == job_id and imported.sessions == [{"course": "c1"}]


def test_delete_is_explicit_idempotent_and_never_removes_a_newer_draft(memory):
    first = str(uuid.uuid4())
    _finish(first, OWNER, {"status": "FEASIBLE", "sessions": [{"course": "c1"}]})
    newer = str(uuid.uuid4())
    _finish(newer, OWNER, {"status": "FEASIBLE", "sessions": [{"course": "c2"}]})

    with pytest.raises(HTTPException) as stale:
        api.delete_draft("system", _request(OWNER), job_id=uuid.UUID(first))
    assert stale.value.status_code == 409
    assert api.get_draft("system", _request(OWNER)).job_id == newer

    assert api.delete_draft("system", _request(OWNER), job_id=uuid.UUID(newer)).status_code == 204
    assert api.delete_draft("system", _request(OWNER)).status_code == 204
    with pytest.raises(HTTPException) as gone:
        api.get_draft("system", _request(OWNER))
    assert gone.value.status_code == 404


def test_draft_change_rejects_oversized_or_malformed_input():
    with pytest.raises(ValueError):
        api.DraftChange(job_id="not-a-uuid")
    with pytest.raises(ValueError):
        api.DraftChange(job_id=str(uuid.uuid4()), edited_rows=[{}] * (api.MAX_DRAFT_ROWS + 1))


# --- PostgreSQL: the draft is written in the same transaction as completion ---

def _database():
    url = os.getenv("TIMETABLE_DRAFT_TEST_DATABASE_URL")
    if not url:
        pytest.skip("Set TIMETABLE_DRAFT_TEST_DATABASE_URL to a database with migrations 131 and 137.")
    return url


def test_postgres_completion_writes_the_draft_and_draft_api_round_trips(monkeypatch):
    url = _database()
    monkeypatch.setattr(jobs, "database_url", lambda: url)
    owner = f"member:draft-test:{uuid.uuid4()}"
    try:
        job_id = jobs.submit(owner, None, _payload(), capacity=50, retention=3600, max_retained=1000)
        with jobs.connection() as db:
            token = uuid.uuid4()
            db.execute("""UPDATE timetable_generation_jobs SET lease=%s, lease_until=now()+interval '1 hour',
                result='{"status":"running"}' WHERE id=%s""", (token, uuid.UUID(job_id)))
        # A failed completion never creates or replaces a draft.
        jobs.update(job_id, token, 60, {"attempt": 1})
        assert jobs.read_draft(owner, "system") is None
        jobs.update(job_id, token, 60, {"status": "completed", "sessions": [{"course": "c1"}], "warnings": []})

        draft = jobs.read_draft(owner, "system")
        assert draft["job_id"] == job_id and draft["sessions"] == [{"course": "c1"}]
        assert "rule_profile" not in draft["snapshot"]
        assert jobs.read_draft(owner, "manual") is None

        saved, conflict = jobs.save_draft(owner, "system", {"job_id": job_id, "edited_rows": [{"day": "Monday"}],
                                                           "applied": True})
        assert not conflict and saved["edited_rows"] == [{"day": "Monday"}] and saved["applied"] is True
        _, stale = jobs.save_draft(owner, "system", {"job_id": str(uuid.uuid4()), "edited_rows": None,
                                                     "applied": False})
        assert stale
        assert jobs.delete_draft(owner, "system", str(uuid.uuid4())) is False
        assert jobs.delete_draft(owner, "system", job_id) is True
        assert jobs.read_draft(owner, "system") is None
    finally:
        with jobs.connection() as db:
            db.execute("DELETE FROM timetable_drafts WHERE owner_key=%s", (owner,))
            db.execute("DELETE FROM timetable_generation_jobs WHERE owner_key=%s", (owner,))


def test_postgres_draft_storage_fault_never_loses_the_finished_job(monkeypatch):
    url = _database()
    monkeypatch.setattr(jobs, "database_url", lambda: url)
    monkeypatch.setattr(jobs, "_DRAFT_FROM_JOB", "INSERT INTO timetable_drafts_missing SELECT %s")
    owner = f"member:draft-test:{uuid.uuid4()}"
    try:
        job_id = jobs.submit(owner, None, _payload(), capacity=50, retention=3600, max_retained=1000)
        token = uuid.uuid4()
        with jobs.connection() as db:
            db.execute("""UPDATE timetable_generation_jobs SET lease=%s, lease_until=now()+interval '1 hour',
                result='{"status":"running"}' WHERE id=%s""", (token, uuid.UUID(job_id)))

        jobs.update(job_id, token, 60, {"status": "completed", "sessions": [{"course": "c1"}], "warnings": []})

        result = jobs.read(job_id, owner)
        assert result["status"] == "completed" and result["sessions"] == [{"course": "c1"}]
        assert result["draft_saved"] is False
    finally:
        with jobs.connection() as db:
            db.execute("DELETE FROM timetable_generation_jobs WHERE owner_key=%s", (owner,))
