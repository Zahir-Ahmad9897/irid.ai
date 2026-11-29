# Tenant database roles and rollout

Migration 134 enables and forces RLS for direct university-keyed tables and
foreign-key descendants. Missing transaction-local scope returns no rows and
rejects inserts. A restrictive policy prevents earlier permissive policies from
weakening the boundary. New tenant tables added in later migrations must add
equivalent policies; include the schema coverage regression in CI.

The operational pool uses `DATABASE_URL`. Better Auth/bootstrap and internal
maintenance use `CONTROL_DATABASE_URL`. Browser input must never select a pool or
set tenant scope. Node derives scope after authoritative membership lookup;
FastAPI verifies JWT signature and membership before its async tenant dependency
sets request scope. Scope is transaction-local and reset between requests.

## Provision with the database administrator

Use separately generated credentials in your deployment secret manager. The
following are role names, not credentials. On a dedicated application database,
the administrator can provision the roles and grants below. Grant the control
login ownership of the application's migration objects using the provider's
supported process; the runtime login must own none of them.

```sql
CREATE ROLE iridai_control LOGIN NOSUPERUSER BYPASSRLS;
CREATE ROLE iridai_runtime LOGIN NOSUPERUSER NOBYPASSRLS;
GRANT CONNECT ON DATABASE iridai TO iridai_control, iridai_runtime;
GRANT USAGE ON SCHEMA public TO iridai_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO iridai_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO iridai_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE iridai_control IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO iridai_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE iridai_control IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO iridai_runtime;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
```

Do not grant runtime membership in control or owner roles. Managed PostgreSQL
providers may reserve BYPASSRLS; provision an equivalent trusted maintenance
connection with the provider rather than weakening runtime policies. Store only
the runtime URL in `APP_DATABASE_URL` for Compose; set `CONTROL_DATABASE_URL`
separately. The local Compose superuser can provide a single-credential fallback;
an ordinary table owner cannot bypass FORCE RLS and needs a separate control
credential even for development. Do not activate migration 134 against an
existing single-owner deployment before provisioning that credential.
production auth/backend startup rejects superuser, BYPASSRLS or table-owning
runtime roles and missing control credentials.

## Deploy in a maintenance window

1. Back up both stores and rehearse on a restored staging copy.
2. Pause application writes. Run Better Auth schema migrations and application
   migrations with the control/migration owner. RLS activation takes table locks;
   measure lock time on realistic data before production rollout.
3. Apply runtime grants and configure separate runtime/control secrets. Disable
   automatic migrations on ordinary production replicas (`RUN_MIGRATIONS=false`)
   after the one-off migration succeeds.
4. Start auth, backend and timetable. The private timetable queue uses a trusted
   database connection; its global queue is separately owner-scoped by the gateway.
5. Run A/B tenant read/write tests with a non-owner login, blank scope, pool reuse,
   owner-with-FORCE behavior and each institution workflow. Confirm all health
   checks, account recovery, exports and maintenance tasks before reopening writes.

Tests in `operational-rls.integration.test.js` execute PostgreSQL policy semantics
in PGlite with explicit non-superuser runtime and table-owner roles. This is not
a substitute for the full deployment/route matrix on PostgreSQL 16.

Control credentials remain highly privileged. Keep private services on loopback
and restrict secret access to the services that need them. Never give a tenant
SQL access, policy editing, arbitrary-query endpoints or control credentials.
