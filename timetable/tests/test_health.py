from contextlib import contextmanager
from unittest.mock import patch

from fastapi.testclient import TestClient
from timetable.main import app


def test_liveness_does_not_need_a_database():
    assert TestClient(app).get('/health/live').json() == {'status': 'alive'}


def test_readiness_checks_queue_schema():
    calls = []

    class Database:
        def execute(self, sql):
            calls.append(sql)

    @contextmanager
    def connection():
        yield Database()

    with patch('timetable.main.jobs.database_url', return_value='configured'), patch('timetable.main.jobs.connection', connection):
        response = TestClient(app).get('/health/ready')
    assert response.status_code == 200
    assert response.json()['database_ready'] is True
    assert calls == ["SET LOCAL statement_timeout = '3000ms'", 'SELECT id FROM timetable_generation_jobs LIMIT 0']


def test_unconfigured_or_unavailable_database_fails_closed():
    client = TestClient(app)
    with patch('timetable.main.jobs.database_url', return_value=None):
        assert client.get('/health').status_code == 503
    with patch('timetable.main.jobs.database_url', return_value='configured'), patch('timetable.main.jobs.connection', side_effect=RuntimeError('private credentials')):
        response = client.get('/health/ready')
    assert response.status_code == 503
    assert response.headers['retry-after'] == '5'
    assert response.json() == {'status': 'degraded', 'database_ready': False}
