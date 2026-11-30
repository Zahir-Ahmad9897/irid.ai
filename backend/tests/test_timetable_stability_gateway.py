"""FR-TIMETABLE-STABILITY-001 at the gateway.

The live timetable a minimal-change generation keeps is read from PostgreSQL
for the payload's (already scope-checked) semesters inside the caller's tenant.
A browser-supplied ``reference_sessions`` is always discarded.
"""
import json
import sys
import unittest
from contextlib import contextmanager
from types import SimpleNamespace
from unittest.mock import patch

import httpx
from fastapi import HTTPException
from starlette.requests import Request

from api.routers import platform_gateway

SEMESTER = "11111111-1111-4111-8111-111111111111"
ORG_ADMIN = {"organization_id": "org-a", "organization_role": "org_admin", "sub": "user-1",
             "department_ids": [], "modules": ["timetable"]}
LIVE_ROW = {"course_id": "c", "semester_id": SEMESTER, "section_id": "s", "section_code": "A", "room_id": "r",
            "teacher_id": "t", "day_of_week": 1, "start_time": "09:00", "end_time": "10:30"}


class FakeDatabase:
    def __init__(self, rows):
        self.rows = rows
        self.statements = []

    def module(self):
        database = self

        class Result:
            def __init__(self, rows):
                self.rows = rows

            def fetchone(self):
                return self.rows[0] if self.rows else None

            def fetchall(self):
                return self.rows

        class Connection:
            @staticmethod
            def execute(sql, params=None):
                database.statements.append((sql, params))
                if "FROM timetable_entries" in sql:
                    return Result(database.rows)
                return Result([])

        @contextmanager
        def get_tenant_db(organization_id):
            database.statements.append(("tenant", organization_id))
            yield Connection()

        return SimpleNamespace(get_tenant_db=get_tenant_db)


def _request(body: dict) -> Request:
    sent = False

    async def receive():
        nonlocal sent
        if sent:
            return {"type": "http.disconnect"}
        sent = True
        return {"type": "http.request", "body": json.dumps(body).encode(), "more_body": False}

    return Request({
        "type": "http", "http_version": "1.1", "method": "POST", "scheme": "http",
        "path": "/timetable/generate", "raw_path": b"/timetable/generate", "query_string": b"",
        "headers": [(b"host", b"localhost:8000"), (b"content-type", b"application/json")],
        "client": ("127.0.0.1", 12345), "server": ("127.0.0.1", 8000),
    }, receive)


class TestLiveTimetableAttachment(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        await platform_gateway.start_gateway()

    async def asyncTearDown(self):
        await platform_gateway.close_gateway()

    async def _generate(self, body, user=ORG_ADMIN, rows=None):
        database = FakeDatabase([LIVE_ROW] if rows is None else rows)
        seen = {}

        async def handler(request: httpx.Request) -> httpx.Response:
            seen["body"] = json.loads(request.content)
            return httpx.Response(202, json={"job_id": "x", "status": "queued"})

        transport = httpx.MockTransport(handler)
        with patch.dict(sys.modules, {"src.db": database.module()}), \
                patch.object(platform_gateway, "_validate_timetable_scope", lambda payload, user: None), \
                patch.object(platform_gateway, "_load_rule_profile", lambda user: None), \
                patch.object(platform_gateway, "_new_gateway_client", side_effect=lambda: httpx.AsyncClient(transport=transport)):
            response = await platform_gateway.timetable_gateway(_request(body), "generate", user)
        return response, seen.get("body"), database.statements

    async def test_minimal_policy_attaches_the_tenant_live_timetable(self):
        body = {"data_source": "system", "change_policy": "minimal",
                "batches": [{"id": SEMESTER}, {"id": "not-a-uuid"}],
                "reference_sessions": [{"course_id": "forged"}]}
        response, forwarded, statements = await self._generate(body)
        self.assertEqual(response.status_code, 202)
        self.assertEqual(forwarded["reference_sessions"], [LIVE_ROW])
        self.assertIn(("tenant", "org-a"), statements)
        query = next(params for sql, params in statements if sql != "tenant" and "FROM timetable_entries" in sql)
        self.assertEqual(query[0], "org-a")
        self.assertEqual(query[1], [SEMESTER])

    async def test_full_policy_discards_a_browser_supplied_live_timetable(self):
        body = {"data_source": "system", "batches": [{"id": SEMESTER}], "reference_sessions": [{"course_id": "forged"}]}
        _response, forwarded, statements = await self._generate(body)
        self.assertIsNone(forwarded["reference_sessions"])
        self.assertFalse(any("FROM timetable_entries" in str(sql) for sql, _ in statements))

    async def test_manual_workspaces_have_no_live_timetable(self):
        external = {"account_type": "external_user", "sub": "x", "modules": ["timetable"]}
        body = {"data_source": "manual", "change_policy": "minimal", "batches": [{"id": SEMESTER}]}
        _response, forwarded, statements = await self._generate(body, user=external)
        self.assertEqual(forwarded["reference_sessions"], [])
        self.assertEqual(statements, [])

    async def test_unknown_policy_is_refused(self):
        with self.assertRaises(HTTPException) as raised:
            await self._generate({"data_source": "system", "change_policy": "everything"})
        self.assertEqual(raised.exception.status_code, 400)

    async def test_an_oversized_live_timetable_is_refused_with_a_way_forward(self):
        with patch.object(platform_gateway, "MAX_LIVE_TIMETABLE_ROWS", 1):
            with self.assertRaises(HTTPException) as raised:
                await self._generate({"data_source": "system", "change_policy": "minimal", "batches": [{"id": SEMESTER}]},
                                     rows=[LIVE_ROW, LIVE_ROW])
        self.assertEqual(raised.exception.status_code, 400)
        self.assertIn("Generate without keeping it", raised.exception.detail)


if __name__ == "__main__":
    unittest.main()
