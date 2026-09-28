import logging
import unittest
from collections import defaultdict
from unittest.mock import patch

from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from api.deps import _log_rate_limit_denial, biometric_limit
from api.security import require_user
from src.rate_limit import (BiometricRateLimiter, ConcurrencyLimitExceeded,
                            RateLimitExceeded)


class SharedMemoryStore:
    """A deterministic stand-in for the one shared PostgreSQL store."""
    def __init__(self):
        self.counts = defaultdict(int)
        self.leases = {}
        self.limits = {}
        self.next_lease = 0

    def configured_limits(self, organization_id):
        return self.limits.get(organization_id, {})

    def consume(self, checks):
        for scope, identity, key, limit, _window in checks:
            if self.counts[(scope, identity, key)] >= limit:
                raise RateLimitExceeded(30, scope)
        for scope, identity, key, _limit, _window in checks:
            self.counts[(scope, identity, key)] += 1

    def acquire(self, organization_id, quota_key, limit):
        active = [x for x in self.leases.values() if x == (organization_id, quota_key)]
        if len(active) >= limit:
            raise ConcurrencyLimitExceeded()
        self.next_lease += 1
        lease = str(self.next_lease)
        self.leases[lease] = (organization_id, quota_key)
        return lease

    def release(self, organization_id, lease_id):
        if self.leases.get(lease_id, (None,))[0] == organization_id:
            self.leases.pop(lease_id)


def user(tenant, subject="user-1"):
    return {"organization_id": tenant, "sub": subject}


class TestBiometricRateLimiter(unittest.TestCase):
    def test_tenant_quotas_are_isolated(self):
        store = SharedMemoryStore()
        store.limits["tenant-a"] = {"recognitionPerMinute": 1}
        store.limits["tenant-b"] = {"recognitionPerMinute": 1}
        replica_a = BiometricRateLimiter(store)
        replica_b = BiometricRateLimiter(store)

        permit = replica_a.check("recognize", user("tenant-a"), "203.0.113.1")
        permit.release()
        with self.assertRaises(RateLimitExceeded):
            replica_b.check("recognize", user("tenant-a"), "203.0.113.1")
        permit = replica_b.check("recognize", user("tenant-b"), "203.0.113.1")
        permit.release()

    def test_replicas_share_concurrency_limit(self):
        store = SharedMemoryStore()
        store.limits["tenant-a"] = {"biometricConcurrentJobs": 1}
        first = BiometricRateLimiter(store).check("recognize", user("tenant-a"), "198.51.100.2")
        with self.assertRaises(ConcurrencyLimitExceeded):
            BiometricRateLimiter(store).check("recognize", user("tenant-a", "user-2"), "198.51.100.3")
        first.release()

    def test_multipart_and_base64_enrollment_share_quota(self):
        store = SharedMemoryStore()
        store.limits["tenant-a"] = {"enrollmentPerHour": 1}
        multipart_replica = BiometricRateLimiter(store)
        base64_replica = BiometricRateLimiter(store)
        permit = multipart_replica.check("enroll", user("tenant-a"), "192.0.2.1")
        permit.release()
        with self.assertRaises(RateLimitExceeded):
            base64_replica.check("enroll", user("tenant-a"), "192.0.2.1")

    def test_identity_deletions_are_limited_across_replicas(self):
        store = SharedMemoryStore()
        store.limits["tenant-a"] = {"identityDeletionPerHour": 1}
        first_replica = BiometricRateLimiter(store)
        second_replica = BiometricRateLimiter(store)

        permit = first_replica.check("identity_delete", user("tenant-a"), "192.0.2.4")
        self.assertNotIn(("tenant", "tenant-a", "biometric_daily"), store.counts)
        self.assertEqual(store.leases[permit.lease_id], ("tenant-a", "identity_mutation"))
        permit.release()
        with self.assertRaises(RateLimitExceeded):
            second_replica.check("identity_delete", user("tenant-a"), "192.0.2.5")

    def test_denial_log_excludes_biometric_payloads(self):
        claims = {
            "organization_id": "tenant-a", "sub": "user-1",
            "image_base64": "SECRET_IMAGE_BYTES", "embedding": [0.1, 0.2],
        }
        with self.assertLogs("api.deps", logging.WARNING) as captured:
            _log_rate_limit_denial(claims, "/recognize/base64", RateLimitExceeded(10, "tenant"))
        output = " ".join(captured.output)
        self.assertIn("tenant-a", output)
        self.assertNotIn("SECRET_IMAGE_BYTES", output)
        self.assertNotIn("embedding", output)

    def test_repeated_http_requests_return_429_and_retry_after(self):
        class DenyingLimiter:
            def check(self, _policy, _user, _client_ip):
                raise RateLimitExceeded(17, "tenant")

        app = FastAPI()
        app.dependency_overrides[require_user] = lambda: user("tenant-a")

        @app.post("/recognize", dependencies=[Depends(biometric_limit("recognize"))])
        def endpoint():
            return {"unexpected": True}

        with patch("api.deps._biometric_rate_limiter", DenyingLimiter()):
            client = TestClient(app)
            for _ in range(2):
                response = client.post("/recognize")
                self.assertEqual(response.status_code, 429)
                self.assertEqual(response.headers["Retry-After"], "17")


if __name__ == "__main__":
    unittest.main()
