"""FR-OPS-OBSERVE-001: request ids, structured request logs and Prometheus metrics.

Privacy (AGENTS.md): log lines carry the method, the route *pattern*, status,
duration and request id only. Never bodies, query strings, headers, tokens,
images, embeddings or exception messages (they can contain personal data);
exceptions are logged by type name.

``/metrics`` is answered only for a direct loopback connection without a proxy
header, or with ``Authorization: Bearer $METRICS_TOKEN``.
"""

from __future__ import annotations

import hmac
import json
import os
import re
import sys
import threading
import time
import uuid
from datetime import datetime, timezone

from fastapi import Request
from fastapi.responses import JSONResponse, PlainTextResponse

SERVICE = "backend"
BUCKETS = (0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0)
SAFE_REQUEST_ID = re.compile(r"^[A-Za-z0-9._-]{8,64}$")
LOOPBACK = {"127.0.0.1", "::1", "::ffff:127.0.0.1"}


def _label(value: object) -> str:
    return re.sub(r'["\\\n]', "_", str(value))


class Metrics:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._requests: dict[tuple[str, str, str], int] = {}
        self._durations: dict[tuple[str, str], list[float]] = {}  # bucket counts..., sum, count
        self._errors: dict[str, int] = {}
        self._started = time.monotonic()

    def observe(self, method: str, route: str, status: int, seconds: float) -> None:
        with self._lock:
            key = (method, route, f"{str(status)[0]}xx")
            self._requests[key] = self._requests.get(key, 0) + 1
            entry = self._durations.setdefault((method, route), [0.0] * (len(BUCKETS) + 2))
            for index, bound in enumerate(BUCKETS):
                if seconds <= bound:
                    entry[index] += 1
            entry[-2] += seconds
            entry[-1] += 1

    def error(self, kind: str) -> None:
        with self._lock:
            self._errors[kind] = self._errors.get(kind, 0) + 1

    def render(self) -> str:
        with self._lock:
            lines = [
                "# HELP ssms_http_requests_total HTTP requests by route pattern and status class.",
                "# TYPE ssms_http_requests_total counter",
            ]
            for (method, route, status), value in self._requests.items():
                lines.append(f'ssms_http_requests_total{{service="{SERVICE}",method="{_label(method)}",route="{_label(route)}",status="{status}"}} {value}')
            lines += ["# HELP ssms_http_request_duration_seconds HTTP request duration.", "# TYPE ssms_http_request_duration_seconds histogram"]
            for (method, route), entry in self._durations.items():
                labels = f'service="{SERVICE}",method="{_label(method)}",route="{_label(route)}"'
                for index, bound in enumerate(BUCKETS):
                    lines.append(f'ssms_http_request_duration_seconds_bucket{{{labels},le="{bound}"}} {int(entry[index])}')
                lines.append(f'ssms_http_request_duration_seconds_bucket{{{labels},le="+Inf"}} {int(entry[-1])}')
                lines.append(f"ssms_http_request_duration_seconds_sum{{{labels}}} {round(entry[-2], 6)}")
                lines.append(f"ssms_http_request_duration_seconds_count{{{labels}}} {int(entry[-1])}")
            lines += ["# HELP ssms_errors_total Unhandled errors by kind.", "# TYPE ssms_errors_total counter"]
            for kind, value in self._errors.items():
                lines.append(f'ssms_errors_total{{service="{SERVICE}",kind="{_label(kind)}"}} {value}')
            lines += ["# HELP ssms_process_uptime_seconds Process uptime.", "# TYPE ssms_process_uptime_seconds gauge",
                      f'ssms_process_uptime_seconds{{service="{SERVICE}"}} {int(time.monotonic() - self._started)}']
        return "\n".join(lines) + "\n"


metrics = Metrics()


def log_event(fields: dict, stream=None) -> None:
    record = {"time": datetime.now(timezone.utc).isoformat(timespec="milliseconds"), "service": SERVICE, **fields}
    (stream or sys.stdout).write(json.dumps(record, separators=(",", ":")) + "\n")
    (stream or sys.stdout).flush()


def route_pattern(request: Request) -> str:
    route = request.scope.get("route")
    path = getattr(route, "path_format", None) or getattr(route, "path", None)
    return path if isinstance(path, str) else "unmatched"


def request_id_for(request: Request) -> str:
    incoming = request.headers.get("x-request-id", "")
    return incoming if SAFE_REQUEST_ID.match(incoming) else str(uuid.uuid4())


async def observe_requests(request: Request, call_next):
    request_id = request_id_for(request)
    request.state.request_id = request_id
    started = time.perf_counter()
    try:
        response = await call_next(request)
    except Exception as exc:  # logged by type only, then the standard 500
        seconds = time.perf_counter() - started
        route = route_pattern(request)
        metrics.error(type(exc).__name__)
        metrics.observe(request.method, route, 500, seconds)
        log_event({"level": "error", "event": "request_error", "requestId": request_id, "method": request.method,
                   "route": route, "status": 500, "errorName": type(exc).__name__, "durationMs": round(seconds * 1000)})
        return JSONResponse(status_code=500, content={"detail": "Request could not be completed."},
                            headers={"X-Request-Id": request_id})
    seconds = time.perf_counter() - started
    route = route_pattern(request)
    metrics.observe(request.method, route, response.status_code, seconds)
    response.headers["X-Request-Id"] = request_id
    if route != "/metrics" and not route.startswith("/health"):
        level = "error" if response.status_code >= 500 else "warn" if response.status_code >= 400 else "info"
        log_event({"level": level, "event": "http_request", "requestId": request_id, "method": request.method,
                   "route": route, "status": response.status_code, "durationMs": round(seconds * 1000)})
    return response


def metrics_allowed(request: Request, environment=os.environ) -> bool:
    host = request.client.host if request.client else ""
    if host in LOOPBACK and "x-forwarded-for" not in request.headers:
        return True
    token = environment.get("METRICS_TOKEN", "")
    header = request.headers.get("authorization", "")
    return bool(token) and header.startswith("Bearer ") and hmac.compare_digest(header[7:].encode(), token.encode())


async def metrics_endpoint(request: Request):
    if not metrics_allowed(request):
        return JSONResponse(status_code=404, content={"detail": "Not Found"})
    return PlainTextResponse(metrics.render(), media_type="text/plain; version=0.0.4; charset=utf-8",
                             headers={"Cache-Control": "no-store"})
