"""Device authentication and admin scoping for the edge API (INV-AUTH-001/002)."""
import contextlib
import uuid

import pytest
from fastapi import HTTPException
from starlette.requests import Request

from api.routers import edge as edge_router
from api.services import edge_admin

DEVICE_ID = str(uuid.uuid4())
SECRET = "s3cret-value"


def request(authorization=None):
    headers = [(b"authorization", authorization.encode())] if authorization else []
    return Request({"type": "http", "method": "POST", "path": "/edge/v1/crops", "headers": headers})


@pytest.fixture(autouse=True)
def fake_device(monkeypatch):
    rows = {DEVICE_ID: {"id": DEVICE_ID, "organization_id": "org-1", "camera_id": "cam", "purpose": "interior",
                        "department_id": None, "camera_name": "C", "active": True,
                        "secret_hash": edge_admin.hash_secret(SECRET)}}
    monkeypatch.setattr(edge_router.edge_repo, "get_device_for_auth", lambda device_id: rows.get(device_id))
    monkeypatch.setattr(edge_router, "control_database_scope", contextlib.nullcontext)
    monkeypatch.setattr(edge_router, "_buckets", edge_router._DeviceBucket())
    return rows


@pytest.mark.parametrize("header", [
    None, "Bearer abc", f"Device {DEVICE_ID}", f"Device not-a-uuid.{SECRET}",
    f"Device {DEVICE_ID}.wrong", f"Device {uuid.uuid4()}.{SECRET}", f"device {DEVICE_ID}.{SECRET}",
])
def test_device_auth_rejects_bad_credentials(header):
    with pytest.raises(HTTPException) as caught:
        edge_router.authenticate_device(request(header))
    assert caught.value.status_code == 401


def test_device_auth_accepts_valid_secret_and_hides_hash():
    device = edge_router.authenticate_device(request(f"Device {DEVICE_ID}.{SECRET}"))
    assert device["organization_id"] == "org-1" and "secret_hash" not in device


def test_revoked_device_is_forbidden(fake_device):
    fake_device[DEVICE_ID]["active"] = False
    with pytest.raises(HTTPException) as caught:
        edge_router.authenticate_device(request(f"Device {DEVICE_ID}.{SECRET}"))
    assert caught.value.status_code == 403


def test_device_rate_limit(monkeypatch):
    monkeypatch.setattr(edge_router, "DEVICE_BURST", 2.0)
    monkeypatch.setattr(edge_router, "DEVICE_RATE_PER_SECOND", 0.0)
    monkeypatch.setattr(edge_router, "_buckets", edge_router._DeviceBucket())
    header = f"Device {DEVICE_ID}.{SECRET}"
    edge_router.authenticate_device(request(header))
    edge_router.authenticate_device(request(header))
    with pytest.raises(HTTPException) as caught:
        edge_router.authenticate_device(request(header))
    assert caught.value.status_code == 429


def test_department_admin_is_scoped_and_org_admin_is_not():
    assert edge_admin.department_scope({"organization_role": "org_admin"}) is None
    assert edge_admin.department_scope({"organization_role": "owner,teacher"}) is None
    assert edge_admin.department_scope({"organization_role": "department_admin", "department_ids": ["d1"]}) == ["d1"]
    assert edge_admin.department_scope({"organization_role": "department_admin"}) == []


def test_device_secret_is_returned_once_and_stored_hashed(monkeypatch):
    stored = {}

    class Repo:
        def get_camera(self, camera_id, org):
            return {"id": camera_id, "department_id": "d1", "enabled": True}

        def create_device(self, **kwargs):
            stored.update(kwargs)
            return True

    monkeypatch.setattr(edge_admin, "audit", lambda *args, **kwargs: None)
    user = {"organization_id": "org-1", "organization_role": "org_admin", "sub": "u1"}
    result = edge_admin.register_device(user, "cam-1", " Gate 1 ", repo=Repo())
    assert stored["secret_hash"] == edge_admin.hash_secret(result["device_secret"])
    assert result["device_secret"] not in str(stored)
    assert result["authorization"] == f"Device {result['device_id']}.{result['device_secret']}"


def test_department_admin_cannot_register_outside_department(monkeypatch):
    class Repo:
        def get_camera(self, camera_id, org):
            return {"id": camera_id, "department_id": "other", "enabled": True}

    user = {"organization_id": "org-1", "organization_role": "department_admin", "department_ids": ["d1"], "sub": "u"}
    with pytest.raises(Exception) as caught:
        edge_admin.register_device(user, "cam-1", "x", repo=Repo())
    assert getattr(caught.value, "status_code", None) == 404


def test_policy_update_rejects_unsafe_thresholds(monkeypatch):
    class Repo:
        def get_camera(self, camera_id, org):
            return {"id": camera_id, "department_id": None, "enabled": True}

    user = {"organization_id": "org-1", "organization_role": "org_admin", "sub": "u"}
    bad = {"t_high": 0.4, "t_low": 0.5, "margin": 0.05, "night_t_high": None}
    with pytest.raises(Exception) as caught:
        edge_admin.update_policy(user, "cam", bad, repo=Repo())
    assert getattr(caught.value, "status_code", None) == 422


def test_admin_routes_require_role_and_tenant_scope():
    admin_dependencies = {dep.dependency for dep in edge_router.admin_router.dependencies}
    assert edge_router.tenant_database_context in admin_dependencies
    for route in edge_router.admin_router.routes:
        names = {dep.call.__name__ for dep in route.dependant.dependencies}
        assert "require_recognition_user" in names, route.path


def test_migration_enables_rls_on_every_edge_table():
    from pathlib import Path
    sql = (Path(__file__).resolve().parents[1] / "migrations/135_edge_recognition.sql").read_text()
    for table in ("edge_devices", "edge_camera_policies", "recognition_events", "edge_messages"):
        assert f"'{table}'" in sql
    assert "FORCE ROW LEVEL SECURITY" in sql and "iridai_scope_guard" in sql
    # Decisions only: no image bytes and no embedding/vector columns.
    import re
    assert "BYTEA" not in sql.upper() and "VECTOR(" not in sql.upper()
    assert not re.search(r"^\s*(embedding|crop|image)\w*\s+(?!DOUBLE)", sql, re.M | re.I)
