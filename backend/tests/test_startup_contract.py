"""Imports the real API module without loading models or opening the DB pool."""
import os
os.environ.setdefault('DATABASE_URL','postgresql://test:test@localhost/test')

def test_api_imports_and_routes_exist():
    from api.main import app
    paths={r.path for r in app.routes}
    assert '/audit-log' in paths
    assert '/attendance/sessions/{session_id}/recognize/base64' in paths
    assert '/attendance/sessions/{session_id}/recognize' in paths
    assert '/api/auth/{path:path}' in paths
    assert '/api/management/{path:path}' in paths
    assert '/timetable/{path:path}' in paths
