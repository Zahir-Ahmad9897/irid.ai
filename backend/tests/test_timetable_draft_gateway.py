"""Saved timetable drafts at the gateway (FR-TIMETABLE-DRAFT-001).

INV-AUTH-001/002: draft reads and deletes reach the timetable service only for
an authenticated timetable user, and the owner the service scopes them to is
stamped by the gateway from the verified token; a browser-supplied owner
header is never forwarded.
"""
import unittest
from unittest.mock import patch

import httpx
from fastapi import HTTPException
from starlette.requests import Request

from api.routers import platform_gateway

DEPT_ADMIN = {"organization_id": "org-a", "organization_role": "department_admin", "sub": "user-1",
              "department_ids": ["d"], "modules": ["timetable"]}
EXTERNAL = {"account_type": "external_user", "sub": "ext-9", "modules": ["timetable"]}
JOB_ID = "6f1c1d1e-8a55-4f4e-9d2e-4f5b1b9b2a10"


def _request(method: str, path: str, query: bytes = b"") -> Request:
    async def receive():
        return {"type": "http.request", "body": b"", "more_body": False}

    return Request({
        "type": "http", "http_version": "1.1", "method": method, "scheme": "http",
        "path": f"/timetable/{path}", "raw_path": f"/timetable/{path}".encode(), "query_string": query,
        "headers": [(b"host", b"localhost:8000"),
                    (platform_gateway.TIMETABLE_OWNER_HEADER.encode(), b"member:org-b:victim")],
        "client": ("127.0.0.1", 12345), "server": ("127.0.0.1", 8000),
    }, receive)


class TestDraftProxy(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        await platform_gateway.start_gateway()

    async def asyncTearDown(self):
        await platform_gateway.close_gateway()

    async def _send(self, request, path, user):
        seen = {}

        async def handler(upstream: httpx.Request) -> httpx.Response:
            seen["url"] = str(upstream.url)
            seen["method"] = upstream.method
            seen["owner"] = upstream.headers.get(platform_gateway.TIMETABLE_OWNER_HEADER)
            return httpx.Response(204)

        transport = httpx.MockTransport(handler)
        with patch.object(platform_gateway, "_new_gateway_client",
                          side_effect=lambda: httpx.AsyncClient(transport=transport)):
            response = await platform_gateway.timetable_gateway(request, path, user)
        return response, seen

    async def test_delete_is_scoped_to_the_verified_user_not_a_forged_header(self):
        response, seen = await self._send(
            _request("DELETE", "drafts/system", f"job_id={JOB_ID}".encode()), "drafts/system", DEPT_ADMIN)

        self.assertEqual(response.status_code, 204)
        self.assertEqual(seen["method"], "DELETE")
        self.assertEqual(seen["owner"], "member:org-a:user-1")
        self.assertTrue(seen["url"].endswith(f"/timetable/drafts/system?job_id={JOB_ID}"))

    async def test_external_workspace_reads_only_its_own_manual_draft(self):
        _, seen = await self._send(_request("GET", "drafts/manual"), "drafts/manual", EXTERNAL)

        self.assertEqual(seen["owner"], "external_user:-:ext-9")

    async def test_user_without_the_timetable_module_is_refused_before_proxying(self):
        with self.assertRaises(HTTPException) as refused:
            await self._send(_request("GET", "drafts/system"), "drafts/system", {**DEPT_ADMIN, "modules": []})
        self.assertEqual(refused.exception.status_code, 403)


if __name__ == "__main__":
    unittest.main()
