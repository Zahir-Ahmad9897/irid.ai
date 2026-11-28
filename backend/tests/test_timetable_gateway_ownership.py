"""Gateway-side tenant binding and bounded input for the timetable module.

INV-AUTH-001 / FR-TIMETABLE-CONSTRAINT-005: the gateway stamps every proxied
timetable request with a server-derived owner key (clients cannot spoof it),
applies one collection-limit contract to every data source, and keeps a single
JSON error envelope even when the upstream crashes.
"""
import json
import unittest
from unittest.mock import patch

import httpx
import pytest
from fastapi import HTTPException
from starlette.requests import Request

from api.routers import platform_gateway
from api.routers.platform_gateway import (
    TIMETABLE_COLLECTION_LIMITS, TIMETABLE_OWNER_HEADER, _check_collection_limits, _timetable_owner_key,
    _validate_timetable_scope,
)


def test_owner_key_separates_external_accounts_from_organization_members():
    assert _timetable_owner_key({"account_type": "external_user", "sub": "u1"}) == "external_user:-:u1"
    assert _timetable_owner_key({"organization_id": "org-a", "sub": "u1"}) == "member:org-a:u1"
    assert _timetable_owner_key({"organization_id": "org-b", "sub": "u1"}) != _timetable_owner_key({"organization_id": "org-a", "sub": "u1"})


def test_collection_limits_name_the_collection_and_the_limit():
    limit = TIMETABLE_COLLECTION_LIMITS["batches"][0]
    with pytest.raises(HTTPException) as exc:
        _check_collection_limits({"batches": [{"id": str(index)} for index in range(limit + 1)]})
    assert exc.value.status_code == 400
    assert "active semesters" in exc.value.detail
    assert str(limit) in exc.value.detail
    assert str(limit + 1) in exc.value.detail


def test_collection_limits_apply_to_institution_payloads_before_database_access():
    user = {"organization_id": "org-a", "organization_role": "org_admin", "department_ids": [], "modules": ["timetable"]}
    payload = {
        "departments": [{"id": "11111111-1111-1111-1111-111111111111"}],
        "batches": [{"id": str(index), "dept": "11111111-1111-1111-1111-111111111111"} for index in range(65)],
    }
    with pytest.raises(HTTPException) as exc:
        _validate_timetable_scope(payload, user)
    assert exc.value.status_code == 400
    assert "active semesters" in exc.value.detail


def _request(path: str, headers: list[tuple[bytes, bytes]]) -> Request:
    sent = False

    async def receive():
        nonlocal sent
        if sent:
            return {"type": "http.disconnect"}
        sent = True
        return {"type": "http.request", "body": b"", "more_body": False}

    return Request({
        "type": "http", "http_version": "1.1", "method": "GET", "scheme": "http",
        "path": path, "raw_path": path.encode(), "query_string": b"",
        "headers": [(b"host", b"localhost:8000"), *headers],
        "client": ("127.0.0.1", 12345), "server": ("127.0.0.1", 8000),
    }, receive)


class TestTrustedTimetableHeaders(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        await platform_gateway.start_gateway()

    async def asyncTearDown(self):
        await platform_gateway.close_gateway()

    async def test_client_supplied_owner_header_is_replaced_by_the_gateway_value(self):
        seen = {}

        async def handler(request: httpx.Request) -> httpx.Response:
            seen["owner"] = request.headers.get(TIMETABLE_OWNER_HEADER)
            return httpx.Response(200, json={"job_id": "x", "status": "queued"})

        transport = httpx.MockTransport(handler)
        with patch.object(platform_gateway, "_new_gateway_client", side_effect=lambda: httpx.AsyncClient(transport=transport)):
            response = await platform_gateway._proxy(
                _request("/timetable/jobs/x", [(TIMETABLE_OWNER_HEADER.encode(), b"member:victim-org:attacker")]),
                "http://timetable.test", "timetable/jobs/x",
                trusted_headers={TIMETABLE_OWNER_HEADER: "member:org-a:user-1"},
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(seen["owner"], "member:org-a:user-1")

    async def test_non_json_upstream_failures_become_a_json_error_envelope(self):
        async def handler(_request: httpx.Request) -> httpx.Response:
            return httpx.Response(500, content=b"Internal Server Error", headers={"content-type": "text/plain"})

        transport = httpx.MockTransport(handler)
        with patch.object(platform_gateway, "_new_gateway_client", side_effect=lambda: httpx.AsyncClient(transport=transport)):
            response = await platform_gateway._proxy(_request("/timetable/jobs/x", []), "http://timetable.test", "timetable/jobs/x")

        self.assertEqual(response.status_code, 500)
        self.assertEqual(json.loads(response.body)["detail"], "A required backend module returned an unexpected response.")

    async def test_protocol_errors_are_reported_as_unavailable_not_crashes(self):
        async def handler(_request: httpx.Request) -> httpx.Response:
            raise httpx.RemoteProtocolError("connection closed")

        transport = httpx.MockTransport(handler)
        with patch.object(platform_gateway, "_new_gateway_client", side_effect=lambda: httpx.AsyncClient(transport=transport)):
            with self.assertRaises(platform_gateway.DomainError) as raised:
                await platform_gateway._proxy(_request("/timetable/jobs/x", []), "http://timetable.test", "timetable/jobs/x")
        self.assertEqual(raised.exception.status_code, 503)
