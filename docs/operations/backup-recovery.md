# Backup and recovery runbook

Status: procedure defined; production provisioning and restore drill pending.
Owner: deployment/database operator. Never restore into an existing live volume.

## Recovery contract

Proposed launch targets (not measured guarantees): RPO <= 15 minutes for both
PostgreSQL and Qdrant; RTO <= 4 hours for isolated full-service recovery.
Adjust snapshot cadence and infrastructure after measuring the first drill.
Cross-store recovery is bounded by the older recoverable store, not solely WAL age.

PostgreSQL stores users, sessions, operational metadata and consent. Qdrant stores
biometric vectors. Reconciliation can compensate interrupted operations; it cannot
regenerate embeddings from metadata. Raw face images are not a backup source.

## Provision before production launch

1. Enable provider-managed PostgreSQL continuous WAL archiving/PITR with retained
   base backups; retain at least 7 days and alert on archive failure and recovery
   point age. Validate that the PostgreSQL 16 plan actually supports PITR.
   Nightly `pg_dump` alone does not support WAL-based PITR.
2. Schedule Qdrant collection snapshots for `QDRANT_COLLECTION` on the deployed
   version (Compose pins 1.15.5). Distributed deployments need the documented
   cluster/shard procedure, not a single-node whole-storage snapshot. Export
   completed snapshots to a separately secured backup destination.
3. Encrypt backups, restrict download/restore privileges, audit access, validate
   checksums and define retention/deletion policy. Backups contain biometric and
   auth data. Never put them in this repository.
4. Preserve migration versions, image digests, vector size/distance/model version,
   snapshot identifiers, SQL recovery timestamp, key-version references and
   configuration in a protected recovery manifest. Keep secrets in the deployment
   secret manager, separately from backups and manifests.
5. Choose coordinated recovery points. Pause writes for a consistent backup pair
   when needed. Keep writes paused during recovery/reconciliation: restoring
   mismatched stores may otherwise drop or invalidate enrollments.

## Restore drill (isolated environment only)

1. Record start time and recovery points. Provision a separate database, Qdrant
   instance and private application deployment with no public ingress.
2. Restore PostgreSQL base backup/WAL to the selected target and restore the
   compatible Qdrant collection snapshot. Verify checksums and vector settings.
3. Use isolated service credentials. Disable outbound email, camera workers,
   webhooks and external agents. Do not attach live volumes or contact production
   dependencies from restored services.
4. Verify migrations and readiness. Compare per-tenant SQL and vector counts
   without dumping identities/vectors. Reconcile isolated stores and review
   discrepancies before enabling writes.
5. Verify sign-in/revocation, A/B tenant read/write isolation, synthetic enrollment,
   threshold rejection, consent withdrawal, deletion and audit attribution.
   Validate consent/deletion state and revoke restored sessions as required by the
   incident recovery policy before reopening real access.
6. Record measured recoverable-data age, RPO for each store, recovery duration,
   failures, evidence locations and operator sign-off. Keep the launch gate open
   when targets fail, correct the procedure and repeat the drill.

No restore drill was executed by writing this runbook. Deployment and backup
account access are needed to provision PITR and validate real recovery.

References: [PostgreSQL 16 PITR](https://www.postgresql.org/docs/16/continuous-archiving.html),
[Qdrant snapshots](https://qdrant.tech/documentation/snapshots/).
