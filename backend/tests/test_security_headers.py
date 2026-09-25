import os
import unittest
from pathlib import Path

os.environ.setdefault("DATABASE_URL", "postgresql://test:test@localhost:5432/iridai_test")

from api.main import security_headers


class SecurityHeaderTests(unittest.TestCase):
    def test_api_headers_include_browser_hardening(self):
        headers = security_headers("development")
        self.assertEqual(headers["X-Frame-Options"], "DENY")
        self.assertEqual(headers["X-Content-Type-Options"], "nosniff")
        self.assertEqual(headers["Referrer-Policy"], "strict-origin-when-cross-origin")
        self.assertIn("frame-ancestors 'none'", headers["Content-Security-Policy"])
        self.assertNotIn("Strict-Transport-Security", headers)

    def test_hsts_is_production_only(self):
        headers = security_headers("production")
        self.assertEqual(headers["Strict-Transport-Security"], "max-age=31536000; includeSubDomains; preload")

    def test_frontend_has_no_remote_font_dependency(self):
        index = (Path(__file__).resolve().parents[2] / "frontend" / "index.html").read_text(encoding="utf-8")
        self.assertNotIn("fonts.googleapis.com", index)
        self.assertNotIn("fonts.gstatic.com", index)

    def test_nginx_policy_blocks_third_party_script_and_frames(self):
        policy = (Path(__file__).resolve().parents[2] / "frontend" / "security-headers.conf").read_text(encoding="utf-8")
        self.assertIn("script-src 'self'", policy)
        self.assertIn("frame-ancestors 'none'", policy)
        self.assertIn("font-src 'self' data:", policy)
        self.assertIn("X-Content-Type-Options", policy)


if __name__ == "__main__":
    unittest.main()
