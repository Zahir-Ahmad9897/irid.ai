import os
import unittest

os.environ.setdefault("DATABASE_URL", "postgresql://test:test@localhost:5432/iridai_test")
os.environ.setdefault("ENVIRONMENT", "development")

from fastapi.testclient import TestClient

from api.main import app, parse_cors_origins


class CorsSecurityTests(unittest.TestCase):
    def test_origin_parser_normalizes_exact_origins(self):
        self.assertEqual(
            parse_cors_origins(" https://app.example.test/,http://localhost:5173 "),
            ["https://app.example.test", "http://localhost:5173"],
        )

    def test_origin_parser_rejects_broad_or_malformed_configuration(self):
        for value in ("", "*", "https://*.example.test", "https://user:pass@example.test", "https://example.test/path"):
            with self.subTest(value=value), self.assertRaises(RuntimeError):
                parse_cors_origins(value)

    def test_preflight_allows_exact_origin_without_credentials(self):
        client = TestClient(app)
        response = client.options("/recognize", headers={
            "Origin": "http://localhost:3000",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "authorization,content-type",
        })
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["access-control-allow-origin"], "http://localhost:3000")
        self.assertNotIn("access-control-allow-credentials", response.headers)

    def test_preflight_rejects_unlisted_origin(self):
        client = TestClient(app)
        response = client.options("/recognize", headers={
            "Origin": "https://evil.example",
            "Access-Control-Request-Method": "POST",
        })
        self.assertEqual(response.status_code, 400)
        self.assertNotIn("access-control-allow-origin", response.headers)


if __name__ == "__main__":
    unittest.main()
