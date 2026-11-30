"""Timetable rule profiles at the gateway (rule catalog v1).

INV-AUTH-002: only an Org Admin (owner/org_admin) may change the profile, the
role comes from the verified token, and the profile used for generation always
comes from PostgreSQL, never from the browser. INV-AUDIT-001: every change is
recorded with the actor, the before value and the after value.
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

STORED = {"catalog_version": 1, "preset": "uet-mardan", "rules": {"teacher.daily_limit": {"params": {"hours": 6}}}}
ORG_ADMIN = {"organization_id": "org-a", "organization_role": "org_admin", "sub": "user-1", "department_ids": [], "modules": ["timetable"]}
DEPT_ADMIN = {**ORG_ADMIN, "organization_role": "department_admin", "department_ids": ["d"]}


class FakeDatabase:
    def __init__(self, stored=None):
        self.stored = stored
        self.statements = []

    def module(self):
        database = self

        class Result:
            def __init__(self, row):
                self.row = row

            def fetchone(self):
                return self.row

        class Connection:
            @staticmethod
            def execute(sql, params=None):
                database.statements.append((sql, params))
                if sql.lstrip().startswith("SELECT timetable_rule_profile"):
                    return Result({"timetable_rule_profile": database.stored})
                if "INSERT INTO organization_settings" in sql:
                    database.stored = json.loads(params[1])
                return Result(None)

        @contextmanager
        def get_tenant_db(organization_id):
            assert organization_id == "org-a"
            yield Connection()

        return SimpleNamespace(get_tenant_db=get_tenant_db)


def _request(method: str, body: bytes = b"") -> Request:
    sent = False

    async def receive():
        nonlocal sent
        if sent:
            return {"type": "http.disconnect"}
        sent = True
        return {"type": "http.request", "body": body, "more_body": False}

    return Request({
        "type": "http", "http_version": "1.1", "method": method, "scheme": "http",
        "path": "/timetable/rules/profile", "raw_path": b"/timetable/rules/profile", "query_string": b"",
        "headers": [(b"host", b"localhost:8000"), (b"content-type", b"application/json")],
        "client": ("127.0.0.1", 12345), "server": ("127.0.0.1", 8000),
    }, receive)


def _validator_transport(seen: dict, status: int = 200, detail: str = ""):
    async def handler(request: httpx.Request) -> httpx.Response:
        seen["url"] = str(request.url)
        seen["body"] = json.loads(request.content)
        if status != 200:
            return httpx.Response(status, json={"detail": detail})
        return httpx.Response(200, json={"profile": {**seen["body"]["profile"], "catalog_version": 1}, "changes": 1})
    return httpx.MockTransport(handler)


class TestRuleProfileEndpoint(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        await platform_gateway.start_gateway()
        self.database = FakeDatabase(stored=STORED)
        self.modules = patch.dict(sys.modules, {"src.db": self.database.module()})
        self.modules.start()

    async def asyncTearDown(self):
        self.modules.stop()
        await platform_gateway.close_gateway()

    async def test_any_timetable_administrator_can_view_but_only_org_admin_is_editable(self):
        response = await platform_gateway._rule_profile_endpoint(_request("GET"), DEPT_ADMIN)
        self.assertEqual(json.loads(response.body), {"profile": STORED, "editable": False})
        response = await platform_gateway._rule_profile_endpoint(_request("GET"), ORG_ADMIN)
        self.assertTrue(json.loads(response.body)["editable"])

    async def test_department_admin_cannot_change_rules(self):
        body = json.dumps({"profile": {"rules": {}}}).encode()
        with self.assertRaises(HTTPException) as raised:
            await platform_gateway._rule_profile_endpoint(_request("PUT", body), DEPT_ADMIN)
        self.assertEqual(raised.exception.status_code, 403)
        self.assertEqual(self.database.stored, STORED)

    async def test_external_account_cannot_change_rules(self):
        body = json.dumps({"profile": {"rules": {}}}).encode()
        with self.assertRaises(HTTPException) as raised:
            await platform_gateway._rule_profile_endpoint(
                _request("PUT", body), {"account_type": "external_user", "sub": "x", "modules": ["timetable"]})
        self.assertEqual(raised.exception.status_code, 403)

    async def test_org_admin_save_is_validated_upstream_stored_and_audited(self):
        seen = {}
        profile = {"preset": "uet-mardan", "rules": {"section.max_idle_gap": {"params": {"minutes": 90}}}}
        transport = _validator_transport(seen)
        with patch.object(platform_gateway, "_new_gateway_client", side_effect=lambda: httpx.AsyncClient(transport=transport)):
            response = await platform_gateway._rule_profile_endpoint(
                _request("PUT", json.dumps({"profile": profile}).encode()), ORG_ADMIN)
        self.assertEqual(response.status_code, 200)
        self.assertTrue(seen["url"].endswith("/timetable/rules/validate"))
        self.assertEqual(self.database.stored["rules"], profile["rules"])
        audit = [params for sql, params in self.database.statements if "tenant_audit_events" in sql]
        self.assertEqual(len(audit), 1)
        organization_id, actor, target, before, after = audit[0]
        self.assertEqual((organization_id, actor, target), ("org-a", "user-1", "org-a"))
        self.assertEqual(json.loads(before), STORED)
        self.assertEqual(json.loads(after)["rules"], profile["rules"])

    async def test_invalid_profile_is_rejected_with_the_catalog_reason_and_not_stored(self):
        seen = {}
        transport = _validator_transport(seen, 400, "'A room hosts one session at a time' cannot be changed")
        body = json.dumps({"profile": {"rules": {"core.room_no_overlap": {"mode": "off"}}}}).encode()
        with patch.object(platform_gateway, "_new_gateway_client", side_effect=lambda: httpx.AsyncClient(transport=transport)):
            with self.assertRaises(HTTPException) as raised:
                await platform_gateway._rule_profile_endpoint(_request("PUT", body), ORG_ADMIN)
        self.assertEqual(raised.exception.status_code, 400)
        self.assertIn("cannot be changed", raised.exception.detail)
        self.assertEqual(self.database.stored, STORED)
        self.assertFalse(any("tenant_audit_events" in sql for sql, _ in self.database.statements))

    async def test_malformed_body_is_rejected_before_any_upstream_call(self):
        with self.assertRaises(HTTPException) as raised:
            await platform_gateway._rule_profile_endpoint(_request("PUT", b"[]"), ORG_ADMIN)
        self.assertEqual(raised.exception.status_code, 400)


def test_generation_uses_the_stored_profile_not_the_browser_value():
    database = FakeDatabase(stored=STORED)
    with patch.dict(sys.modules, {"src.db": database.module()}):
        assert platform_gateway._load_rule_profile(ORG_ADMIN) == STORED
    # External manual-workspace accounts always use the default preset.
    assert platform_gateway._load_rule_profile({"account_type": "external_user", "sub": "x"}) is None


class TestGenerateAttachesStoredProfile(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        await platform_gateway.start_gateway()

    async def asyncTearDown(self):
        await platform_gateway.close_gateway()

    async def test_browser_supplied_rule_profile_is_replaced(self):
        seen = {}

        async def handler(request: httpx.Request) -> httpx.Response:
            seen["body"] = json.loads(request.content)
            return httpx.Response(202, json={"job_id": "x", "status": "queued"})

        transport = httpx.MockTransport(handler)
        external = {"account_type": "external_user", "sub": "x", "modules": ["timetable"]}
        body = {"data_source": "manual", "rule_profile": {"rules": {"section.daily_minimum": {"mode": "off"}}}}
        request = _request("POST", json.dumps(body).encode())
        with patch.object(platform_gateway, "_validate_timetable_scope", lambda payload, user: None), \
                patch.object(platform_gateway, "_new_gateway_client", side_effect=lambda: httpx.AsyncClient(transport=transport)):
            response = await platform_gateway.timetable_gateway(request, "generate", external)
        self.assertEqual(response.status_code, 202)
        self.assertIsNone(seen["body"]["rule_profile"])

    async def test_validate_endpoint_is_not_publicly_reachable(self):
        with self.assertRaises(HTTPException) as raised:
            await platform_gateway.timetable_gateway(_request("POST"), "rules/validate", ORG_ADMIN)
        self.assertEqual(raised.exception.status_code, 404)
