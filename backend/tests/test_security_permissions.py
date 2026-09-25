import inspect

import pytest
from fastapi import HTTPException
from starlette.requests import Request
from api.security import require_admin, require_role, require_user


def request(headers=None):
    raw_headers = [(key.lower().encode(), value.encode()) for key, value in (headers or {}).items()]
    return Request({"type": "http", "method": "GET", "path": "/", "headers": raw_headers})


def test_auth_disabled_environment_cannot_create_a_fallback_principal(monkeypatch):
    monkeypatch.setenv("AUTH_DISABLED", "true")
    with pytest.raises(HTTPException) as caught:
        require_user(request())
    assert caught.value.status_code == 401


def test_security_module_contains_no_auth_bypass_branch():
    source = inspect.getsource(require_user)
    assert "AUTH_DISABLED" not in source
    assert "local-development" not in source

@pytest.mark.parametrize('role',['teacher','log_viewer','department_admin',''])
def test_only_organization_admins_can_read_full_audit(role):
    with pytest.raises(HTTPException):
        require_admin({'organization_role':role})

@pytest.mark.parametrize('role',['owner','org_admin'])
def test_tenant_administrators_allowed(role):
    require_admin({'organization_role':role})

def test_platform_admin_cannot_use_tenant_permission():
    with pytest.raises(HTTPException):
        require_admin({'role':'super_admin','organization_role':'owner'})

def test_viewer_cannot_recognize():
    with pytest.raises(HTTPException):
        require_role({'organization_role':'log_viewer'},'owner','org_admin','department_admin')

def test_membership_revalidation_requires_active_organization():
    constants = require_user.__code__.co_consts
    sql = ' '.join(value for value in constants if isinstance(value, str))
    assert "JOIN organization o" in sql
    assert "o.lifecycle_status='active'" in sql
