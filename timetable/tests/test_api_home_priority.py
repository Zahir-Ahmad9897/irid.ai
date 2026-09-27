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
