"""Imports the real API module without loading models or opening the DB pool."""
import os
from pathlib import Path
from tests.route_helpers import flat_routes

os.environ.setdefault("DATABASE_URL", "postgresql://test:test@localhost/test")


def test_main_remains_a_small_composition_root():
    source = (Path(__file__).parents[1] / "api" / "main.py").read_text(encoding="utf-8")
    assert len(source.splitlines()) < 100
    assert "app.include_router" in source
    assert "def lifespan" not in source
    assert "def parse_cors_origins" not in source


def test_api_imports_and_routes_exist():
    from api.main import app
    paths={r.path for r in flat_routes(app)}
    assert '/audit-log' in paths
    assert '/attendance/sessions/{session_id}/recognize/base64' in paths
    assert '/attendance/sessions/{session_id}/recognize' in paths
    assert '/api/auth/{path:path}' in paths
    assert '/api/management/{path:path}' in paths
    assert '/timetable/{path:path}' in paths
