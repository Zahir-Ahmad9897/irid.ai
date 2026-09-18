import pytest
from fastapi import HTTPException

from api.security import require_module


def test_active_module_is_allowed():
    require_module({"organization_id": "org-1", "modules": ["security"]}, "security")


@pytest.mark.parametrize("claims", [
    {},
    {"organization_id": "org-1", "modules": []},
    {"organization_id": "org-1", "modules": ["attendance_beta"]},
    {"role": "super_admin", "modules": ["security"]},
])
def test_missing_or_owner_access_fails_closed(claims):
    with pytest.raises(HTTPException) as error:
        require_module(claims, "security")
    assert error.value.status_code == 403
