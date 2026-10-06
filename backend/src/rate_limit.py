"""Shared PostgreSQL rate limiting for compute-heavy biometric operations."""

from __future__ import annotations

import hashlib
import logging
import os
import time
from dataclasses import dataclass
from typing import Protocol
from uuid import uuid4

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class RateLimitPolicy:
    quota_key: str
    tenant_limit: int
    user_limit: int
    ip_limit: int
    window_seconds: int
    subscription_key: str
    counts_as_image: bool = True
    concurrency_key: str = "biometric_inference"
    concurrency_subscription_key: str = "biometricConcurrentJobs"


POLICIES = {
    "recognize": RateLimitPolicy("recognition", 120, 60, 120, 60, "recognitionPerMinute"),
    "recognize_base64": RateLimitPolicy("recognition_base64", 60, 30, 60, 60, "recognitionBase64PerMinute"),
    # Both enrollment transports intentionally consume the same quota.
    "enroll": RateLimitPolicy("enrollment", 10, 5, 10, 3600, "enrollmentPerHour"),
    "attendance": RateLimitPolicy("attendance_recognition", 240, 120, 240, 60, "attendanceRecognitionPerMinute"),
    "identity_delete": RateLimitPolicy(
        "identity_deletion", 20, 10, 20, 3600, "identityDeletionPerHour",
        counts_as_image=False,
        concurrency_key="identity_mutation",
        concurrency_subscription_key="identityConcurrentMutations",
    ),
}


class RateLimitExceeded(Exception):
    def __init__(self, retry_after: int, scope: str):
        self.retry_after = max(1, retry_after)
        self.scope = scope
        super().__init__(f"Biometric request quota exceeded for {scope}")


class ConcurrencyLimitExceeded(Exception):
    def __init__(self, retry_after: int = 1):
        self.retry_after = retry_after
        super().__init__("Tenant biometric concurrency limit exceeded")


class RateLimitStore(Protocol):
    def configured_limits(self, organization_id: str) -> dict[str, int]: ...
    def consume(self, checks: list[tuple[str, str, str, int, int]]) -> None: ...
    def acquire(self, organization_id: str, quota_key: str, limit: int) -> str: ...
    def release(self, organization_id: str, lease_id: str) -> None: ...


def _scope_hash(value: str) -> str:
    pepper = os.getenv("RATE_LIMIT_HASH_PEPPER", "iridai-rate-limit-v1")
    return hashlib.sha256(f"{pepper}:{value}".encode()).hexdigest()


class PostgresRateLimitStore:
    """Atomic counters and leases shared by every API process and replica."""

    def configured_limits(self, organization_id: str) -> dict[str, int]:
        from src.db import get_db
        with get_db() as conn:
            rows = conn.execute(
                "SELECT limits FROM organization_entitlements "
                "WHERE organization_id=%s AND status='active' AND starts_at<=NOW() "
                "AND (ends_at IS NULL OR ends_at>NOW())",
                (organization_id,),
            ).fetchall()
        merged: dict[str, int] = {}
        for row in rows:
            for key, value in (row["limits"] or {}).items():
                if isinstance(value, int) and value > 0:
                    merged[key] = max(merged.get(key, 0), value)
        return merged

    def consume(self, checks: list[tuple[str, str, str, int, int]]) -> None:
        from src.db import get_db
        now_epoch = int(time.time())
        normalized = []
        for scope, identity, quota_key, limit, window in checks:
            bucket_epoch = now_epoch - (now_epoch % window)
            normalized.append((scope, _scope_hash(identity), quota_key, limit, window, bucket_epoch))

        with get_db() as conn:
            conn.execute("DELETE FROM biometric_rate_limit_counters WHERE expires_at<=NOW()")
            # Transaction-scoped locks make check+increment atomic across replicas.
            for item in sorted(normalized):
                conn.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", ("rate:" + ":".join(map(str, item[:3])),))
            for scope, scope_hash, quota_key, limit, window, bucket_epoch in normalized:
                row = conn.execute(
                    "SELECT request_count FROM biometric_rate_limit_counters "
                    "WHERE scope_kind=%s AND scope_hash=%s AND quota_key=%s AND bucket_start=to_timestamp(%s)",
                    (scope, scope_hash, quota_key, bucket_epoch),
                ).fetchone()
                if row and row["request_count"] >= limit:
                    raise RateLimitExceeded(bucket_epoch + window - now_epoch, scope)
            for scope, scope_hash, quota_key, _limit, window, bucket_epoch in normalized:
                conn.execute(
                    "INSERT INTO biometric_rate_limit_counters "
                    "(scope_kind,scope_hash,quota_key,bucket_start,window_seconds,request_count,expires_at) "
                    "VALUES (%s,%s,%s,to_timestamp(%s),%s,1,to_timestamp(%s)) "
                    "ON CONFLICT (scope_kind,scope_hash,quota_key,bucket_start) "
                    "DO UPDATE SET request_count=biometric_rate_limit_counters.request_count+1",
                    (scope, scope_hash, quota_key, bucket_epoch, window, bucket_epoch + window + 60),
                )

    def acquire(self, organization_id: str, quota_key: str, limit: int) -> str:
        from src.db import get_db
        lease_id = str(uuid4())
        ttl = int(os.getenv("BIOMETRIC_LEASE_TTL_SECONDS", "300"))
        with get_db() as conn:
            conn.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (f"concurrency:{organization_id}:{quota_key}",))
            conn.execute(
                "DELETE FROM biometric_concurrency_leases WHERE organization_id=%s AND quota_key=%s AND expires_at<=NOW()",
                (organization_id, quota_key),
            )
            count = conn.execute(
                "SELECT COUNT(*) AS value FROM biometric_concurrency_leases "
                "WHERE organization_id=%s AND quota_key=%s AND expires_at>NOW()",
                (organization_id, quota_key),
            ).fetchone()["value"]
            if count >= limit:
                raise ConcurrencyLimitExceeded()
            conn.execute(
                "INSERT INTO biometric_concurrency_leases (lease_id,organization_id,quota_key,expires_at) "
                "VALUES (%s,%s,%s,NOW()+(%s * INTERVAL '1 second'))",
                (lease_id, organization_id, quota_key, ttl),
            )
        return lease_id

    def release(self, organization_id: str, lease_id: str) -> None:
        from src.db import get_db
        with get_db() as conn:
            conn.execute(
                "DELETE FROM biometric_concurrency_leases WHERE organization_id=%s AND lease_id=%s",
                (organization_id, lease_id),
            )


@dataclass
class RateLimitPermit:
    store: RateLimitStore
    organization_id: str
    lease_id: str

    def release(self) -> None:
        try:
            self.store.release(self.organization_id, self.lease_id)
        except Exception:
            # A stale lease self-expires. Do not replace a valid inference
            # response with a teardown error during a transient DB outage.
            logger.exception(
                "biometric_rate_limit_lease_release_failed tenant=%s",
                self.organization_id,
            )


class BiometricRateLimiter:
    def __init__(self, store: RateLimitStore | None = None):
        self.store = store or PostgresRateLimitStore()

    def check(self, policy_name: str, user: dict, client_ip: str) -> RateLimitPermit:
        policy = POLICIES[policy_name]
        organization_id = str(user["organization_id"])
        user_id = str(user["sub"])
        configured = self.store.configured_limits(organization_id)
        tenant_limit = configured.get(policy.subscription_key, policy.tenant_limit)
        daily_limit = configured.get("biometricImagesPerDay", 5000)
        checks = [
            ("tenant", organization_id, policy.quota_key, tenant_limit, policy.window_seconds),
            ("user", f"{organization_id}:{user_id}", policy.quota_key, policy.user_limit, policy.window_seconds),
            # Tenant-prefix the application IP bucket so a university NAT cannot
            # consume another tenant's allowance. A gateway should also apply a
            # global pre-authentication IP limit.
            ("ip", f"{organization_id}:{client_ip}", policy.quota_key, policy.ip_limit, policy.window_seconds),
        ]
        if policy.counts_as_image:
            checks.append(("tenant", organization_id, "biometric_daily", daily_limit, 86400))
        self.store.consume(checks)
        concurrent = configured.get(
            policy.concurrency_subscription_key, 1 if not policy.counts_as_image else 2
        )
        lease_id = self.store.acquire(organization_id, policy.concurrency_key, concurrent)
        return RateLimitPermit(self.store, organization_id, lease_id)
