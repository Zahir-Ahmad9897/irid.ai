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

    def test_invalid_token_remains_401(self):
        client = MagicMock()
        client.get_signing_key_from_jwt.side_effect = security.PyJWKClientError("unknown kid")
        with patch("api.security.jwks_client", return_value=client):
            for _ in range(5):
                with self.assertRaises(HTTPException) as caught:
                    security.require_user(request())
        self.assertEqual(caught.exception.status_code, 503)


if __name__ == "__main__":
    unittest.main()
