"""FR-TIMETABLE-QUEUE-001: a busy solver queues jobs fairly instead of refusing them.

Jobs wait in a first-in, first-out PostgreSQL queue shared by the API's
embedded workers and dedicated ``python -m timetable.worker`` processes. Each
owner has one active job and each organization a bounded number, a running job
keeps its lease alive on a timer, and a job whose worker dies or shuts down is
reclaimed by another worker.
"""
import os
import threading
import time
import uuid
from contextlib import contextmanager

import pytest
from fastapi import HTTPException
from starlette.requests import Request

from timetable import api, jobs
from timetable import worker as worker_module

ACTIVE = "SELECT count(*) FROM timetable_generation_jobs WHERE result->>'status' IN ('queued','running')"
# Large retention so the tests never prune finished jobs that belong to others.
KEEP = 10 ** 8


def _payload(**extra):
    return {"data_source": "system", "config": {"day_start_time": "08:00"}, "courses": [{"id": "c1"}], **extra}


def _database(monkeypatch):
    url = os.getenv("TIMETABLE_DRAFT_TEST_DATABASE_URL")
    if not url:
        pytest.skip("Set TIMETABLE_DRAFT_TEST_DATABASE_URL to a database with migrations 131 and 137.")
    monkeypatch.setattr(jobs, "database_url", lambda: url)


def _require_idle_queue():
    with jobs.connection() as db:
        if db.execute(ACTIVE).fetchone()[0]:
            pytest.skip("Other generations are active in this database; a test worker would take them.")


def _cleanup(pattern):
    with jobs.connection() as db:
        db.execute("DELETE FROM timetable_drafts WHERE owner_key LIKE %s", (pattern,))
        db.execute("DELETE FROM timetable_generation_jobs WHERE owner_key LIKE %s", (pattern,))


def _request(owner):
    return Request({"type": "http", "method": "GET", "path": "/timetable/jobs/x", "query_string": b"",
                    "headers": [(api.OWNER_HEADER.encode(), owner.encode())]})


def test_members_share_their_organization_tenant_and_external_users_stand_alone():
    assert jobs.tenant_key("member:org-1:user-1") == jobs.tenant_key("member:org-1:user-2") == "member:org-1"
    assert jobs.tenant_key("member:org-2:user-1") != jobs.tenant_key("member:org-1:user-1")
    assert jobs.tenant_key("external_user:-:user-9") == "external_user:-:user-9"
    assert jobs.tenant_key("member:-:user-3") == "member:-:user-3"


def test_a_running_job_renews_its_lease_until_it_finishes(monkeypatch):
    items = [("job-1", {"courses": []}, "token-1")]
    renewals = []
    monkeypatch.setattr(jobs, "claim", lambda _seconds: items.pop() if items else None)
    monkeypatch.setattr(jobs, "renew", lambda job, token, _seconds: renewals.append((job, token)) or True)
    stop = threading.Event()
    held = {}

    def run(_identifier, _payload, _persist):
        held.update(jobs._HELD)
        time.sleep(0.5)  # a solve far longer than the renewal interval
        stop.set()

    jobs.worker(stop, run, 0.3)  # renews every 0.1 s

    assert len(renewals) >= 3 and set(renewals) == {("job-1", "token-1")}
    assert held == {"job-1": "token-1"}
    assert jobs._HELD == {}


def test_dedicated_worker_requires_the_job_database(monkeypatch):
    monkeypatch.setattr(jobs, "database_url", lambda: None)
    assert worker_module.main(threading.Event()) == 2


def test_dedicated_worker_runs_its_solver_slots_and_hands_jobs_back_on_stop(monkeypatch):
    class Db:
        def execute(self, *_args):
            return None

    @contextmanager
    def connection():
        yield Db()

    started, released = [], []
    monkeypatch.setattr(jobs, "database_url", lambda: "postgresql://unused")
    monkeypatch.setattr(jobs, "connection", connection)
    monkeypatch.setattr(jobs, "worker", lambda _stop, _run, seconds: started.append(seconds))
    monkeypatch.setattr(jobs, "release_held_leases", lambda: released.append(True))
    monkeypatch.setenv("TIMETABLE_WORKER_THREADS", "3")
    stop = threading.Event()
    outcome = {}
    # Not the main thread, so the worker leaves pytest's signal handlers alone.
    runner = threading.Thread(target=lambda: outcome.setdefault("code", worker_module.main(stop)))
    runner.start()
    deadline = time.monotonic() + 5
    while len(started) < 3 and time.monotonic() < deadline:
        time.sleep(0.02)
    stop.set()
    runner.join(5)

    assert outcome["code"] == 0
    assert started == [api.JOB_LEASE_SECONDS] * 3
    assert released == [True]


def test_postgres_busy_service_queues_jobs_in_order_with_fair_limits(monkeypatch):
    _database(monkeypatch)
    run = uuid.uuid4().hex[:8]
    owners = [f"member:queue-{run}-a:u1", f"member:queue-{run}-a:u2",
              f"member:queue-{run}-b:u1", f"external_user:-:queue-{run}-x"]
    try:
        with jobs.connection() as db:
            capacity = db.execute(ACTIVE).fetchone()[0] + len(owners)
        # More jobs than solver slots are accepted; they wait instead of failing.
        ids = [jobs.submit(owner, None, _payload(), capacity, KEEP, 1000, tenant_limit=2) for owner in owners]
        positions = [jobs.read(job, owner)["queue_position"] for job, owner in zip(ids, owners)]
        assert positions == list(range(positions[0], positions[0] + len(owners)))
        assert api.get_job(ids[3], _request(owners[3])).queue_position == positions[3]

        with pytest.raises(HTTPException) as own:
            jobs.submit(owners[0], None, _payload(), capacity + 10, KEEP, 1000, tenant_limit=5)
        assert own.value.status_code == 429 and own.value.detail == jobs.OWNER_BUSY

        with pytest.raises(HTTPException) as organization:
            jobs.submit(f"member:queue-{run}-a:u3", None, _payload(), capacity + 10, KEEP, 1000, tenant_limit=2)
        assert organization.value.status_code == 429
        assert organization.value.detail == jobs.TENANT_BUSY.format(limit=2)

        with pytest.raises(HTTPException) as full:
            jobs.submit(f"member:queue-{run}-c:u1", None, _payload(), capacity, KEEP, 1000, tenant_limit=2)
        assert full.value.status_code == 429 and full.value.detail == jobs.QUEUE_FULL
        assert full.value.headers["Retry-After"] == "60"

        # A queued job stays private to its owner.
        assert jobs.read(ids[0], owners[2]) is None
    finally:
        _cleanup(f"%queue-{run}%")


def test_postgres_workers_complete_queued_jobs_from_several_organizations(monkeypatch):
    _database(monkeypatch)
    _require_idle_queue()
    monkeypatch.setattr(api, "prepare_snapshot", lambda payload: payload)
    monkeypatch.setattr(api, "validate_solution", lambda _payload, _result: [])
    monkeypatch.setattr(api.preflight_module, "preflight", lambda _path: None)
    lock = threading.Lock()
    started, running, peak = [], [0], [0]

    def solve(payload):
        with lock:
            started.append(payload["marker"])
            running[0] += 1
            peak[0] = max(peak[0], running[0])
        time.sleep(0.3)
        with lock:
            running[0] -= 1
        return {"status": "FEASIBLE", "sessions": [{"course": payload["marker"]}]}

    monkeypatch.setattr(api, "generate_home_first", solve)
    run = uuid.uuid4().hex[:8]
    # Three organizations with two administrators each, all generating at once.
    owners = [f"member:load-{run}-{org}:u{user}" for org in "abc" for user in (1, 2)]
    stop = threading.Event()
    workers = [threading.Thread(target=jobs.worker, args=(stop, api._run_job, 15), daemon=True) for _ in range(2)]
    try:
        ids = [jobs.submit(owner, None, _payload(marker=owner), 50, KEEP, 1000, tenant_limit=2) for owner in owners]
        for thread in workers:
            thread.start()
        deadline = time.monotonic() + 60
        results = []
        while time.monotonic() < deadline:
            results = [jobs.read(job, owner) for job, owner in zip(ids, owners)]
            if all(result["status"] == "completed" for result in results):
                break
            time.sleep(0.2)

        assert [result["status"] for result in results] == ["completed"] * len(owners)
        assert [result["sessions"] for result in results] == [[{"course": owner}] for owner in owners]
        assert sorted(started) == sorted(owners), "every job runs exactly once"
        assert peak[0] == 2, "two solver slots work in parallel and never more"
        for owner, job in zip(owners, ids):
            assert jobs.read_draft(owner, "system")["job_id"] == job
    finally:
        stop.set()
        for thread in workers:
            thread.join(5)
        _cleanup(f"%load-{run}%")


def test_postgres_a_job_from_a_dead_or_stopped_worker_is_reclaimed(monkeypatch):
    _database(monkeypatch)
    _require_idle_queue()
    owner = f"member:lease-{uuid.uuid4().hex[:8]}:u1"
    try:
        job_id = jobs.submit(owner, None, _payload(), 50, KEEP, 1000)
        identifier, _payload_seen, token = jobs.claim(1)
        assert identifier == job_id
        assert jobs.renew(identifier, token, 1) is True
        assert jobs.renew(identifier, uuid.uuid4(), 1) is False, "only the lease holder can renew"

        # The worker dies: renewals stop and another worker reclaims the job.
        time.sleep(1.5)
        identifier, _payload_seen, second = jobs.claim(60)
        assert identifier == job_id and second != token
        with pytest.raises(RuntimeError):
            jobs.update(identifier, token, 60, {"attempt": 1})  # the dead holder is fenced out

        # A worker that shuts down hands the job back for immediate reclaim.
        jobs._HELD[identifier] = second
        try:
            jobs.release_held_leases()
        finally:
            jobs._HELD.pop(identifier, None)
        with pytest.raises(RuntimeError):
            jobs.update(identifier, second, 60, {"attempt": 1})
        identifier, _payload_seen, third = jobs.claim(60)
        assert identifier == job_id and third not in (token, second)
        with jobs.connection() as db:
            assert db.execute("SELECT deliveries FROM timetable_generation_jobs WHERE id=%s",
                              (uuid.UUID(job_id),)).fetchone()[0] == 3
    finally:
        _cleanup(owner)
