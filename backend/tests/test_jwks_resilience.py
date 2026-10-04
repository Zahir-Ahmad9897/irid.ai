import os
import unittest
from unittest.mock import MagicMock, patch

os.environ.setdefault("AUTH_ISSUER", "https://auth.example.test")
os.environ.setdefault("AUTH_AUDIENCE", "iridai-api")

from fastapi import HTTPException
from starlette.requests import Request

from api import security


def request():
    return Request({"type": "http", "headers": [(b"authorization", b"Bearer token")]})


class JwksResilienceTests(unittest.TestCase):
    def setUp(self):
        security._jwks_failures = 0
        security._jwks_open_until = 0

    def test_jwks_network_failure_is_controlled_503(self):
        client = MagicMock()
        client.get_signing_key_from_jwt.side_effect = OSError("timeout")
        with patch("api.security.jwks_client", return_value=client):
            with self.assertRaises(HTTPException) as caught:
                security.require_user(request())
        self.assertEqual(caught.exception.status_code, 503)
        self.assertEqual(caught.exception.headers["Retry-After"], "15")

    def test_unknown_key_id_remains_401_and_cannot_trip_breaker(self):
        client = MagicMock()
        client.get_signing_key_from_jwt.side_effect = security.PyJWKClientError("unknown kid")
        with patch("api.security.jwks_client", return_value=client):
            for _ in range(5):
                with self.assertRaises(HTTPException) as caught:
                    security.require_user(request())
                self.assertEqual(caught.exception.status_code, 401)
        self.assertEqual(security._jwks_failures, 0)
        self.assertEqual(security._jwks_open_until, 0)

    def test_issuer_mismatch_is_diagnosable_without_exposing_token(self):
        signing_key = MagicMock()
        signing_key.key = "public-key"
        with patch("api.security._signing_key", return_value=signing_key), \
             patch("api.security.jwt.decode", side_effect=security.jwt.InvalidIssuerError("secret token detail")), \
             self.assertLogs("api.security", level="ERROR") as captured:
            with self.assertRaises(HTTPException) as caught:
                security.require_user(request())

        output = " ".join(captured.output)
        self.assertEqual(caught.exception.status_code, 401)
        self.assertEqual(caught.exception.detail, "Invalid or expired session.")
        self.assertIn("reason=issuer_mismatch", output)
        self.assertNotIn("token", output.lower())
        self.assertNotIn("secret", output.lower())

    def test_expired_token_has_privacy_safe_reason_code(self):
        signing_key = MagicMock()
        signing_key.key = "public-key"
        with patch("api.security._signing_key", return_value=signing_key), \
             patch("api.security.jwt.decode", side_effect=security.jwt.ExpiredSignatureError("raw jwt")), \
             self.assertLogs("api.security", level="INFO") as captured:
            with self.assertRaises(HTTPException) as caught:
                security.require_user(request())

        output = " ".join(captured.output)
        self.assertEqual(caught.exception.status_code, 401)
        self.assertIn("reason=expired", output)
        self.assertNotIn("raw jwt", output)


if __name__ == "__main__":
    unittest.main()
