from tests.route_helpers import flat_routes
import asyncio
import os
from unittest.mock import MagicMock, patch

os.environ.setdefault('DATABASE_URL', 'postgresql://test:test@localhost/iridai_test')

from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from api.deps import tenant_database_context
from api.security import require_user
from src import db


def test_async_tenant_dependency_reaches_sync_database_work_and_resets():
    connection = MagicMock()
    pool = MagicMock()
    pool.connection.return_value.__enter__.return_value = connection
    app = FastAPI()
    app.dependency_overrides[require_user] = lambda: {'organization_id': 'org-a', 'sub': 'u1'}

    @app.get('/tenant', dependencies=[Depends(tenant_database_context)])
    def endpoint():
        with db.get_db():
            pass
        return {'ok': True}

    with patch.object(db, 'POOL', pool):
        assert TestClient(app).get('/tenant').status_code == 200
        assert any(call.args == ("SELECT set_config('iridai.tenant_id', %s, true)", ('org-a',)) for call in connection.execute.call_args_list)
        connection.reset_mock()
        with db.get_db():
            pass
        # A later unscoped operation must not inherit the preceding HTTP tenant.
        assert len(connection.execute.call_args_list) == 1  # statement timeout only


def test_parallel_contexts_do_not_mix_tenants_or_maintenance_privilege():
    async def check(tenant):
        with db.tenant_database_scope(tenant):
            await asyncio.sleep(0)
            return db._tenant_scope.get(), db._control_scope.get()

    async def run():
        return await asyncio.gather(check('org-a'), check('org-b'))

    assert asyncio.run(run()) == [('org-a', False), ('org-b', False)]
    assert db._tenant_scope.get() is None
    with db.control_database_scope():
        assert db._control_scope.get() is True
    assert db._control_scope.get() is False


def test_all_biometric_routes_require_database_scope_dependency():
    from api.main import app
    from api.routers import attendance, enrollment, identities, logs, recognition
    endpoints = {route.endpoint for module in (attendance, enrollment, identities, logs, recognition) for route in module.router.routes}
    checked = 0
    for route in flat_routes(app):
        if getattr(route, 'endpoint', None) in endpoints:
            assert any(item.call is tenant_database_context for item in route.dependant.dependencies), route.path
            checked += 1
    assert checked == len(endpoints)
