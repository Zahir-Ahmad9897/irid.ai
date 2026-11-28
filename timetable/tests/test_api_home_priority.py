import pytest
import time

from timetable import api


@pytest.fixture(autouse=True)
def isolate_job_orchestration(monkeypatch):
    """These tests exercise retries/statuses; validation has its own suite."""
    monkeypatch.setattr(api, 'prepare_snapshot', lambda payload: payload)
    monkeypatch.setattr(api, 'validate_solution', lambda _payload, _result: [])


def test_preflight_repair_diagnostics_cover_general_resource_categories():
    diagnostics = api._repair_diagnostics([
        '[TEACHER] Missing assignment', '[ROOM] Lab shortage',
        '[SECTION] Too few days', '[COURSE] Invalid duration',
    ])

    assert {item['kind'] for item in diagnostics} == {'teacher', 'room', 'semester', 'course'}
    assert all(item['path'].startswith('/') for item in diagnostics)


def test_failed_solver_returns_policy_diagnostic(monkeypatch):
    monkeypatch.setattr(api.preflight_module, 'preflight', lambda _path: None)
    monkeypatch.setattr(api, 'generate_home_first', lambda _payload: {
        'status': 'INFEASIBLE', 'sessions': [],
        'error': 'Owned and approved borrowed labs still cannot fit all sessions.',
    })
    api._JOBS['diagnostic'] = {'job_id': 'diagnostic', 'status': 'queued'}
    api._run_job('diagnostic', {'config': {}})
    assert api._JOBS['diagnostic']['error'] == 'Owned and approved borrowed labs still cannot fit all sessions.'


def test_background_generation_uses_home_first_policy(monkeypatch):
    called = []
    monkeypatch.setattr(api.preflight_module, 'preflight', lambda _path: None)
    monkeypatch.setattr(api, 'generate_home_first', lambda payload: called.append(payload) or {
        'status': 'OPTIMAL', 'sessions': [{'course': 'primary'}], 'objective': 0, 'wall_time': 0.01,
    })
    api._JOBS['job'] = {'job_id': 'job', 'status': 'queued'}
    api._run_job('job', {'config': {}})
    assert len(called) == 1
    assert called[0]['config']['generation_attempt'] == 1
    assert api._JOBS['job']['status'] == 'completed'
    assert api._JOBS['job']['sessions'] == [{'course': 'primary'}]


def test_generation_retries_with_new_seed_until_an_attempt_succeeds(monkeypatch):
    calls = []
    monkeypatch.setattr(api.preflight_module, 'preflight', lambda _path: None)

    def staged(payload):
        calls.append((payload['config']['generation_attempt'], payload['config']['generation_seed'],
                      payload['config']['time_limit_sec']))
        if len(calls) < 3:
            return {'status': 'UNKNOWN', 'sessions': []}
        return {'status': 'FEASIBLE', 'sessions': [{'course': 'recovered'}]}

    monkeypatch.setattr(api, 'generate_home_first', staged)
    api._JOBS['retry'] = {'job_id': 'retry', 'status': 'queued'}

    api._run_job('retry', {'config': {'generation_seed': 20, 'time_limit_sec': 300}})

    assert calls == [(1, 20, 140), (2, 21, 80), (3, 22, 80)]
    assert api._JOBS['retry']['status'] == 'completed'
    assert api._JOBS['retry']['sessions'] == [{'course': 'recovered'}]
    assert api._JOBS['retry']['attempt'] == 3
    assert api._JOBS['retry']['attempt_progress'] == 100


def test_completed_feasible_fallback_reports_optimization_warning(monkeypatch):
    monkeypatch.setattr(api.preflight_module, 'preflight', lambda _path: None)
    monkeypatch.setattr(api, 'generate_home_first', lambda _payload: {
        'status': 'FEASIBLE', 'sessions': [{'course': 'primary'}],
        'optimization_status': 'UNKNOWN',
    })
    api._JOBS['fallback'] = {'job_id': 'fallback', 'status': 'queued'}

    api._run_job('fallback', {'config': {}})

    assert api._JOBS['fallback']['status'] == 'completed'
    assert api._JOBS['fallback']['sessions'] == [{'course': 'primary'}]
    assert any('[OPTIMIZATION]' in warning for warning in api._JOBS['fallback']['warnings'])


def test_large_reliability_path_does_not_expose_internal_solver_notice(monkeypatch):
    monkeypatch.setattr(api.preflight_module, 'preflight', lambda _path: print(
        '[CAPACITY] Software may borrow 20 hours.'))
    monkeypatch.setattr(api, 'generate_home_first', lambda _payload: {
        'status': 'FEASIBLE', 'sessions': [{'course': 'primary'}],
        'optimization_status': 'SKIPPED_LARGE_SNAPSHOT',
    })
    api._JOBS['large-success'] = {'job_id': 'large-success', 'status': 'queued'}

    api._run_job('large-success', {'config': {}})

    assert api._JOBS['large-success']['warnings'] == []


def test_relaxed_idle_notice_uses_tenant_configuration(monkeypatch):
    monkeypatch.setattr(api.preflight_module, 'preflight', lambda _path: None)
    monkeypatch.setattr(api, 'generate_home_first', lambda _payload: {
        'status': 'FEASIBLE', 'sessions': [{'course': 'primary'}],
        'optimization_status': 'SKIPPED_LARGE_SNAPSHOT',
        'relaxed_constraints': ['section_idle_gap'],
    })
    api._JOBS['configured-idle'] = {'job_id': 'configured-idle', 'status': 'queued'}

    api._run_job('configured-idle', {'config': {'max_section_idle_minutes': 90}})

    assert any('90-minute' in warning for warning in api._JOBS['configured-idle']['warnings'])
    assert all('[CAPACITY]' not in warning for warning in api._JOBS['configured-idle']['warnings'])


def test_timeout_is_reported_as_retryable_search_limit(monkeypatch):
    monkeypatch.setattr(api.preflight_module, 'preflight', lambda _path: None)
    monkeypatch.setattr(api, 'generate_home_first', lambda _payload: {
        'status': 'UNKNOWN', 'sessions': [],
    })
    api._JOBS['timeout'] = {'job_id': 'timeout', 'status': 'queued'}

    api._run_job('timeout', {'config': {}})

    assert api._JOBS['timeout']['solver_status'] == 'UNKNOWN'
    assert 'time limit' in api._JOBS['timeout']['error']
    assert 'fewer departments' in api._JOBS['timeout']['error']


def test_invalid_external_resource_error_is_preserved(monkeypatch):
    monkeypatch.setattr(api.preflight_module, 'preflight', lambda _path: None)
    monkeypatch.setattr(api, 'generate_home_first', lambda _payload: (_ for _ in ()).throw(
        ValueError('No owned or explicitly shared room matches a course.')
    ))
    api._JOBS['invalid'] = {'job_id': 'invalid', 'status': 'queued'}

    api._run_job('invalid', {'config': {}})

    assert api._JOBS['invalid']['status'] == 'failed'
    assert api._JOBS['invalid']['error'] == 'No owned or explicitly shared room matches a course.'


def test_invalid_successful_drafts_are_retried_and_never_returned(monkeypatch):
    calls = []
    monkeypatch.setattr(api.preflight_module, 'preflight', lambda _path: None)
    monkeypatch.setattr(api, 'generate_home_first', lambda payload: calls.append(payload) or {
        'status': 'FEASIBLE', 'sessions': [{'course': 'incomplete'}],
    })
    monkeypatch.setattr(api, 'validate_solution', lambda _payload, _result: [
        '[COMPLETENESS] A required session is missing.',
    ])
    api._JOBS['invalid-output'] = {'job_id': 'invalid-output', 'status': 'queued'}

    api._run_job('invalid-output', {'config': {'generation_seed': 5}})

    assert len(calls) == api.MAX_GENERATION_ATTEMPTS
    assert api._JOBS['invalid-output']['solver_status'] == 'INVALID_SOLUTION'
    assert api._JOBS['invalid-output']['sessions'] == []
    assert 'invalid draft' in api._JOBS['invalid-output']['error']


def test_terminal_jobs_are_pruned_by_retention_policy(monkeypatch):
    now = time.time()
    monkeypatch.setattr(api, 'JOB_RETENTION_SECONDS', 10)
    api._JOBS['expired-job'] = {
        'job_id': 'expired-job', 'status': 'completed', 'updated_at': now - 11,
    }
    api._JOBS['active-job'] = {
        'job_id': 'active-job', 'status': 'running', 'updated_at': now - 100,
    }

    with api._JOBS_LOCK:
        api._prune_jobs_locked(now)

    assert 'expired-job' not in api._JOBS
    assert 'active-job' in api._JOBS
