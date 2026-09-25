"""Private-service gateway for the unified backend deployment.

Better Auth remains the authority for sessions and passwords.  The timetable
solver is also kept isolated, but neither service needs a public listener: the
single FastAPI deployment proxies the small control-plane requests to loopback.
"""

from __future__ import annotations

import os

import httpx
from fastapi import APIRouter, Request
from fastapi.responses import Response

from api.core.errors import DomainError


router = APIRouter()
_client: httpx.AsyncClient | None = None

_HOP_BY_HOP = {
    "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
    "te", "trailer", "transfer-encoding", "upgrade", "content-length",
}


async def start_gateway() -> None:
    global _client
    _client = httpx.AsyncClient(
        timeout=httpx.Timeout(connect=2.0, read=65.0, write=10.0, pool=2.0),
        limits=httpx.Limits(max_connections=100, max_keepalive_connections=20),
    )


async def close_gateway() -> None:
    global _client
    if _client is not None:
        await _client.aclose()
        _client = None


async def _proxy(request: Request, upstream: str, path: str) -> Response:
    if _client is None:
        raise DomainError(503, "The platform gateway is not ready.")
    url = f"{upstream.rstrip('/')}/{path.lstrip('/')}"
    headers = {
        name: value for name, value in request.headers.items()
        if name.lower() not in _HOP_BY_HOP and name.lower() != "host"
    }
    headers["x-forwarded-host"] = request.headers.get("host", "")
    headers["x-forwarded-proto"] = request.url.scheme
    try:
        upstream_response = await _client.request(
            request.method,
            url,
            params=request.query_params,
            content=await request.body(),
            headers=headers,
        )
    except (httpx.ConnectError, httpx.ConnectTimeout, httpx.ReadTimeout, httpx.PoolTimeout) as exc:
        raise DomainError(503, "A required backend module is temporarily unavailable.") from exc

    response = Response(content=upstream_response.content, status_code=upstream_response.status_code)
    for name, value in upstream_response.headers.multi_items():
        if name.lower() not in _HOP_BY_HOP:
            response.headers.append(name, value)
    return response


AUTH_UPSTREAM = os.getenv("INTERNAL_AUTH_URL", "http://127.0.0.1:3005")
TIMETABLE_UPSTREAM = os.getenv("INTERNAL_TIMETABLE_URL", "http://127.0.0.1:8020")


@router.api_route("/api/auth/{path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])
async def auth_gateway(request: Request, path: str) -> Response:
    return await _proxy(request, AUTH_UPSTREAM, f"api/auth/{path}")


@router.api_route("/api/management/{path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])
async def management_gateway(request: Request, path: str) -> Response:
    return await _proxy(request, AUTH_UPSTREAM, f"api/management/{path}")


@router.api_route("/timetable/{path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])
async def timetable_gateway(request: Request, path: str) -> Response:
    return await _proxy(request, TIMETABLE_UPSTREAM, f"timetable/{path}")
