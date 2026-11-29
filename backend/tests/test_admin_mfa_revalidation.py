from contextlib import contextmanager
import os
from time import time
from types import SimpleNamespace

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import HTTPException
from starlette.requests import Request

os.environ.setdefault('DATABASE_URL', 'postgresql://test:test@localhost/iridai_test')

from api import security
from src import db


@pytest.mark.parametrize('enabled', [False, True])
def test_existing_signed_token_revalidates_mfa_for_combined_admin_roles(monkeypatch, enabled):
    monkeypatch.setenv('AUTH_ISSUER', 'https://issuer.example')
    monkeypatch.setenv('AUTH_AUDIENCE', 'synthetic-api')
    monkeypatch.setenv('REQUIRE_ADMIN_MFA', 'true')
    key = ec.generate_private_key(ec.SECP256R1())
    token = jwt.encode({'sub': 'u1', 'organization_id': 'org-a', 'iss': 'https://issuer.example',
                        'aud': 'synthetic-api', 'iat': int(time()), 'exp': int(time()) + 60}, key, algorithm='ES256')
    monkeypatch.setattr(security, '_signing_key', lambda _token: SimpleNamespace(key=key.public_key()))
    calls = []

    class Connection:
        def execute(self, sql, params):
            calls.append((sql, params))
            result = {'enabled': enabled} if 'AS enabled' in sql else {
                'id': 'member-a', 'role': 'org_admin,teacher', 'modules': ['security'], 'departments': [],
            }
            return SimpleNamespace(fetchone=lambda: result)

    @contextmanager
    def tenant(organization_id):
        assert organization_id == 'org-a'
        yield Connection()

    monkeypatch.setattr(db, 'get_tenant_db', tenant)
    request = Request({'type': 'http', 'headers': [(b'authorization', f'Bearer {token}'.encode())]})
    if enabled:
        assert security.require_user(request)['organization_role'] == 'org_admin,teacher'
    else:
        with pytest.raises(HTTPException) as error:
            security.require_user(request)
        assert error.value.status_code == 403
    assert len(calls) == 2  # exactly one membership and one factor query
