"""Fail-closed helpers for transaction-local PostgreSQL tenant context."""

from contextlib import contextmanager

from src.db import POOL


def require_tenant_id(organization_id: str) -> str:
    if not isinstance(organization_id, str) or not organization_id.strip():
        raise ValueError("A non-empty organization ID is required for tenant database work.")
    return organization_id.strip()


@contextmanager
def tenant_transaction(organization_id: str):
    tenant_id = require_tenant_id(organization_id)
    with POOL.connection() as connection:
        with connection.transaction():
            connection.execute(
                "SELECT set_config('iridai.tenant_id', %s, true)",
                (tenant_id,),
            )
            yield connection
