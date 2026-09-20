import pytest
from fastapi import HTTPException
from api.security import require_admin, require_role, require_user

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
