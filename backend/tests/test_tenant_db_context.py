import os
import unittest
from unittest.mock import patch

os.environ.setdefault("DATABASE_URL", "postgresql://test:test@localhost:5432/iridai_test")

from src.db import get_tenant_db


class Transaction:
    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False


class Connection:
    def __init__(self):
        self.calls = []

    def transaction(self):
        return Transaction()

    def execute(self, query, params):
        self.calls.append((query, params))


class ConnectionContext:
    def __init__(self, connection):
        self.connection = connection

    def __enter__(self):
        return self.connection

    def __exit__(self, *_args):
        return False


class Pool:
    def __init__(self, connection):
        self.connection_instance = connection

    def connection(self, timeout=None):
        return ConnectionContext(self.connection_instance)


class TenantDatabaseContextTests(unittest.TestCase):
    def test_context_sets_transaction_local_tenant_before_queries(self):
        connection = Connection()
        with patch("src.db.POOL", Pool(connection)):
            with get_tenant_db("org-a") as scoped:
                self.assertIs(scoped, connection)
        self.assertEqual(connection.calls, [
            ("SELECT set_config('statement_timeout', %s, true)", ("5000ms",)),
            ("SELECT set_config('iridai.tenant_id', %s, true)", ("org-a",)),
        ])

    def test_empty_tenant_never_opens_a_connection(self):
        connection = Connection()
        with patch("src.db.POOL", Pool(connection)):
            with self.assertRaises(ValueError):
                with get_tenant_db(""):
                    pass
        self.assertEqual(connection.calls, [])


if __name__ == "__main__":
    unittest.main()
