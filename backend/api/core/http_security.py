"""HTTP boundary configuration shared by the FastAPI application."""

from __future__ import annotations

import os
import time
from urllib.parse import urlsplit

from fastapi import Request


def security_headers(environment: str) -> dict[str, str]:
    headers = {
        "Content-Security-Policy": "default-src 'none'; base-uri 'none'; frame-ancestors 'none';",
        "X-Frame-Options": "DENY",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "strict-origin-when-cross-origin",
        "Permissions-Policy": "camera=(self), microphone=(self), geolocation=(), payment=(), usb=()",
        "Cross-Origin-Resource-Policy": "same-site",
    }
    if environment.strip().lower() == "production":
        headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains; preload"
    return headers


def parse_cors_origins(raw: str) -> list[str]:
    """Accept exact HTTP(S) origins only; paths, credentials, and wildcards fail closed."""
    origins: list[str] = []
    for item in raw.split(","):
        origin = item.strip()
        if not origin:
            continue
        parsed = urlsplit(origin)
        if (
            parsed.scheme not in {"http", "https"}
            or not parsed.hostname
            or parsed.username
            or parsed.password
            or parsed.path not in {"", "/"}
            or parsed.query
            or parsed.fragment
            or "*" in origin
        ):
            raise RuntimeError(
                "CORS_ORIGINS must contain exact HTTP(S) origins without paths or wildcards."
            )
        normalized = f"{parsed.scheme}://{parsed.netloc}"
        if normalized not in origins:
            origins.append(normalized)
    if not origins:
        raise RuntimeError("CORS_ORIGINS must contain at least one trusted origin.")
    return origins


async def add_security_headers(request: Request, call_next):
    started = time.perf_counter()
    response = await call_next(request)
    response.headers.setdefault(
        "Server-Timing", f"app;dur={(time.perf_counter() - started) * 1000:.1f}"
    )
    for name, value in security_headers(os.getenv("ENVIRONMENT", "development")).items():
        response.headers.setdefault(name, value)
    return response
