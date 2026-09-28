# Biometric rate-limit requirements

## FR-RECOG-002 — Shared recognition quotas

- Goal: prevent an authenticated actor from monopolizing shared inference capacity.
- Preconditions: the JWT is verified and contains authoritative user and organization identifiers.
- Expected behavior: NGINX applies coarse public-IP limits, then PostgreSQL atomically enforces tenant, user, tenant-scoped IP, daily-image, and tenant-concurrency limits before image decoding or inference. Base64 recognition has a stricter default than multipart recognition.
- Failure behavior: return `429 Too Many Requests` with `Retry-After`; log only tenant/user/route/decision metadata.
- Authorization: rate limiting supplements and does not replace endpoint authorization.
- Acceptance: counters are shared across replicas; one tenant cannot consume another tenant's quota; limits can be overridden by positive integer entitlement keys.

## FR-ENROLL-002 — Shared enrollment quotas

- Goal: protect persistent enrollment and inference resources from automated abuse.
- Preconditions: the caller passed enrollment authorization.
- Expected behavior: multipart and base64 enrollment consume the same strict hourly tenant/user/IP quota and the same daily/concurrency quotas.
- Failure behavior: reject before decode, inference, vector mutation, or database enrollment writes with `429` and `Retry-After`.
- Authorization: owner, organization-admin, and permitted department-admin rules remain authoritative.
- Acceptance: changing transport cannot bypass the enrollment limit; denial logs contain no image data or embeddings.

## FR-IDENTITY-002 — Shared destructive-operation quotas

- Goal: prevent compromised or abusive accounts from issuing unbounded identity-deletion operations.
- Preconditions: the JWT is verified and contains authoritative user and organization identifiers.
- Expected behavior: PostgreSQL atomically enforces hourly tenant, user, and tenant-scoped IP quotas plus a dedicated tenant mutation-concurrency limit.
- Failure behavior: return `429 Too Many Requests` with `Retry-After` before any database, vector-index, or audit mutation.
- Authorization: throttling supplements and does not replace the stricter organization-admin and department-admin rules on each route.
- Acceptance: counters are shared across replicas; deletion traffic does not consume biometric image or inference allowances; tenant entitlement values can lower or raise the defaults.

Subscription limit keys are `recognitionPerMinute`, `recognitionBase64PerMinute`, `enrollmentPerHour`, `attendanceRecognitionPerMinute`, `identityDeletionPerHour`, `biometricImagesPerDay`, `biometricConcurrentJobs`, and `identityConcurrentMutations`.
