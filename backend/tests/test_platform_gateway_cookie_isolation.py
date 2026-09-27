import unittest
from unittest.mock import patch

import httpx
from starlette.requests import Request

from api.routers import platform_gateway


def request_for(path: str) -> Request:
    sent = False

    async def receive():
        nonlocal sent
        if sent:
            return {"type": "http.disconnect"}
        sent = True
        return {"type": "http.request", "body": b"", "more_body": False}

    return Request({
        "type": "http",
        "http_version": "1.1",
        "method": "GET",
        "scheme": "http",
        "path": path,
        "raw_path": path.encode(),
        "query_string": b"",
        "headers": [(b"host", b"localhost:8000")],
        "client": ("127.0.0.1", 12345),
        "server": ("127.0.0.1", 8000),
    }, receive)


class TestGatewayCookieIsolation(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        await platform_gateway.start_gateway()

    async def asyncTearDown(self):
        await platform_gateway.close_gateway()

    async def test_upstream_session_cookie_is_not_replayed_to_next_request(self):
        cookies_seen = []

        async def handler(request: httpx.Request) -> httpx.Response:
            cookies_seen.append(request.headers.get("cookie"))
            if request.url.path == "/login":
                return httpx.Response(200, headers={"set-cookie": "session=private; Path=/"})
            return httpx.Response(401)

        transport = httpx.MockTransport(handler)

        def client_factory():
            return httpx.AsyncClient(transport=transport)

        with patch.object(platform_gateway, "_new_gateway_client", side_effect=client_factory) as factory:
            first = await platform_gateway._proxy(request_for("/login"), "http://auth.test", "login")
            second = await platform_gateway._proxy(request_for("/private"), "http://auth.test", "private")

        self.assertEqual(first.status_code, 200)
        self.assertEqual(second.status_code, 401)
        self.assertEqual(cookies_seen, [None, None])
        self.assertEqual(factory.call_count, 2)
