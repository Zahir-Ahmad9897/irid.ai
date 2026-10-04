import os
from unittest.mock import MagicMock, patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from psycopg_pool import PoolTimeout

os.environ.setdefault("DATABASE_URL", "postgresql://test:test@localhost:5432/iridai_test")

from api.main import database_unavailable_handler
from src import db


def test_pool_acquisition_is_bounded_and_translated():
    pool = MagicMock()
    pool.connection.side_effect = PoolTimeout("busy")

    with patch.object(db, "POOL", pool), pytest.raises(db.DatabaseUnavailableError):
        with db.get_db():
            raise AssertionError("unreachable")

    pool.connection.assert_called_once_with(timeout=db.DB_POOL_TIMEOUT_SECONDS)


def test_connection_sets_transaction_local_statement_timeout():
    connection = MagicMock()
    context = MagicMock()
    context.__enter__.return_value = connection
    pool = MagicMock()
    pool.connection.return_value = context

    with patch.object(db, "POOL", pool):
        with db.get_db() as acquired:
            assert acquired is connection

    connection.execute.assert_called_once_with(
        "SELECT set_config('statement_timeout', %s, true)",
        (f"{db.DB_STATEMENT_TIMEOUT_MS}ms",),
    )


def test_database_unavailability_has_retryable_safe_http_response():
    app = FastAPI()
    app.add_exception_handler(db.DatabaseUnavailableError, database_unavailable_handler)

    @app.get("/database-operation")
    def operation():
        raise db.DatabaseUnavailableError("internal connection detail")

    response = TestClient(app).get("/database-operation")
    assert response.status_code == 503
    assert response.headers["Retry-After"] == "5"
    assert response.json() == {"detail": "Database temporarily unavailable; please retry."}
    assert "internal connection detail" not in response.text
