import pytest

from src.tenant_db import require_tenant_id


def test_tenant_id_is_required_and_normalized():
    assert require_tenant_id(" org-1 ") == "org-1"
    for value in (None, "", "   ", 123):
        with pytest.raises(ValueError):
            require_tenant_id(value)
