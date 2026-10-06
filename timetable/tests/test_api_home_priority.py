from timetable import api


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
    assert called == [{'config': {}}]
    assert api._JOBS['job']['status'] == 'completed'
    assert api._JOBS['job']['sessions'] == [{'course': 'primary'}]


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
