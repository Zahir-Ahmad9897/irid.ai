"""FR-OPS-OBSERVE-001: request logs, request ids and metrics without personal data."""

import io
import json
import os
import unittest
from unittest import mock

os.environ.setdefault("DATABASE_URL", "postgresql://test:test@localhost:5432/iridai_test")

from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.core import observability
from api.core.observability import Metrics, metrics_allowed, metrics_endpoint, observe_requests


def build_app():
    app = FastAPI()
    app.middleware("http")(observe_requests)
    app.add_api_route("/metrics", metrics_endpoint, methods=["GET"])

    @app.post("/api/people/{person_id}/enroll")
    async def enroll(person_id: str):
        return {"ok": True}

    @app.get("/api/boom")
    async def boom():
        raise RuntimeError("embedding [0.12, 0.98] for private@uni.example")

    return app


class ObservabilityTests(unittest.TestCase):
    def setUp(self):
        self.stream = io.StringIO()
        self.metrics = Metrics()
        patches = [
            mock.patch.object(observability, "metrics", self.metrics),
            mock.patch.object(observability, "log_event", lambda fields, stream=None: observability.__dict__["_original_log"](fields, self.stream)),
        ]
        observability.__dict__.setdefault("_original_log", observability.log_event)
        for patch in patches:
            patch.start()
            self.addCleanup(patch.stop)
        self.client = TestClient(build_app(), raise_server_exceptions=False)

    def lines(self):
        return [json.loads(line) for line in self.stream.getvalue().splitlines()]

    def test_request_line_has_route_pattern_status_and_request_id_only(self):
        response = self.client.post(
            "/api/people/7f9e2b1c-0000-4000-8000-123456789abc/enroll?email=private@uni.example",
            headers={"x-request-id": "gateway-req-0001", "authorization": "Bearer secret-token"},
            json={"name": "Private Person"},
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["x-request-id"], "gateway-req-0001")
        [line] = self.lines()
        self.assertEqual(line["route"], "/api/people/{person_id}/enroll")
        self.assertEqual((line["event"], line["status"], line["requestId"], line["method"]), ("http_request", 200, "gateway-req-0001", "POST"))
        text = self.stream.getvalue()
        for secret in ("private@uni.example", "secret-token", "Private Person", "7f9e2b1c"):
            self.assertNotIn(secret, text)

    def test_unhandled_error_is_logged_by_type_and_returns_a_generic_500(self):
        response = self.client.get("/api/boom", headers={"x-request-id": "bad id with spaces"})
        self.assertEqual(response.status_code, 500)
        self.assertEqual(response.json(), {"detail": "Request could not be completed."})
        self.assertRegex(response.headers["x-request-id"], r"^[0-9a-f-]{36}$")
        [line] = self.lines()
        self.assertEqual((line["event"], line["errorName"], line["route"]), ("request_error", "RuntimeError", "/api/boom"))
        self.assertNotIn("private@uni.example", self.stream.getvalue())
        self.assertNotIn("0.12", self.stream.getvalue())

    def test_metrics_render_prometheus_text_with_bounded_labels(self):
        self.client.post("/api/people/abc123def456ghi789/enroll")
        self.client.get("/not/a/route/123")
        self.client.get("/api/boom")
        text = self.metrics.render()
        self.assertIn('ssms_http_requests_total{service="backend",method="POST",route="/api/people/{person_id}/enroll",status="2xx"} 1', text)
        self.assertIn('route="unmatched",status="4xx"', text)
        self.assertIn('ssms_errors_total{service="backend",kind="RuntimeError"} 1', text)
        self.assertNotIn("abc123def456ghi789", text)
        self.assertNotIn("not/a/route", text)

    def test_metrics_access_is_loopback_or_token_only(self):
        request = lambda host, headers: mock.Mock(client=mock.Mock(host=host), headers=headers)
        self.assertTrue(metrics_allowed(request("127.0.0.1", {}), {}))
        self.assertFalse(metrics_allowed(request("127.0.0.1", {"x-forwarded-for": "203.0.113.9"}), {}))
        self.assertFalse(metrics_allowed(request("203.0.113.9", {}), {}))
        self.assertFalse(metrics_allowed(request("203.0.113.9", {"authorization": "Bearer wrong"}), {"METRICS_TOKEN": "right-token"}))
        self.assertTrue(metrics_allowed(request("203.0.113.9", {"authorization": "Bearer right-token"}), {"METRICS_TOKEN": "right-token"}))
        self.assertFalse(metrics_allowed(request("203.0.113.9", {"authorization": "Bearer "}), {"METRICS_TOKEN": ""}))

    def test_application_and_gateway_are_wired(self):
        from pathlib import Path
        root = Path(__file__).resolve().parents[1]
        main = (root / "api" / "main.py").read_text(encoding="utf-8")
        gateway = (root / "api" / "routers" / "platform_gateway.py").read_text(encoding="utf-8")
        self.assertIn('app.middleware("http")(observe_requests)', main)
        self.assertIn('app.add_api_route("/metrics", metrics_endpoint', main)
        self.assertIn('headers["x-request-id"] = request_id', gateway)


if __name__ == "__main__":
    unittest.main()
