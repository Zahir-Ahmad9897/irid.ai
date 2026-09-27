import { readdir, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

// These two migrations were applied locally before their checked-in SQL was
// finalized. Keep the original ledger checksums; accept only the known pair of
// hashes after checking that the expected schema is actually present.
const compatibleAppliedMigrations = {
  "100_biometric_rate_limits.sql": {
    applied: "245e5c2a1980339406043fbbd093e6d5ea05d349a67f884b7add1d0478127e99",
    current: "80a0df8172ec8886c78a60c07bacc40cbff1ee3daf582259e4b81627b385315e",
    relations: ["biometric_rate_limit_counters", "biometric_rate_limit_expiry_idx", "biometric_concurrency_leases", "biometric_concurrency_scope_idx"],
  },
  "101_biometric_enrollment_state.sql": {
    applied: "267ad3b1d7ae4588bc3fa1b74b463b2b6733376c9cfc7a1fdf9d2f2f2a2340c7",
    current: "9ad6539263637c1e247cb57c480835d1234af3f95ee32644b27f01d7b010d461",
    relations: ["biometric_enrollment_operations", "biometric_enrollment_recovery_idx"],
    column: ["biometric_identity_records", "enrollment_state"],
    constraint: "biometric_identity_enrollment_state_check",
  },
};

export async function isCompatibleAppliedMigration(client, name, applied, current) {
  const known = compatibleAppliedMigrations[name];
  if (!known || known.applied !== applied || known.current !== current) return false;
  const schema = await client.query(
    `SELECT (SELECT COUNT(*)::int FROM unnest($1::text[]) AS relation_name
             WHERE to_regclass(relation_name) IS NOT NULL) AS relations,
            ($2::text[] IS NULL OR EXISTS (
              SELECT 1 FROM information_schema.columns
              WHERE table_name=($2::text[])[1] AND column_name=($2::text[])[2]
            )) AS has_column,
            ($3::text IS NULL OR EXISTS (
              SELECT 1 FROM pg_constraint WHERE conname=$3
            )) AS has_constraint`,
    [known.relations, known.column || null, known.constraint || null],
  );
  const row = schema.rows[0];
  return row.relations === known.relations.length && row.has_column && row.has_constraint;
}

export async function migrateApplication(
  db,
  directory = process.env.APP_MIGRATIONS_DIR ||
    fileURLToPath(new URL("../../backend/migrations/", import.meta.url)),
) {
  const client = await db.connect();
  try {
    await client.query(
      "SELECT pg_advisory_lock(hashtext('iridai-app-migrations'))",
    );
    await client.query(
      "CREATE TABLE IF NOT EXISTS application_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())",
    );
    for (const name of (await readdir(directory))
      .filter((x) => /^\d+.*\.sql$/.test(x))
      .sort()) {
      const sql = await readFile(`${directory}/${name}`, "utf8");
      const checksum = createHash("sha256").update(sql).digest("hex");
      const existing = await client.query(
        "SELECT checksum FROM application_migrations WHERE name=$1",
        [name],
      );
      if (existing.rowCount) {
        if (existing.rows[0].checksum !== checksum &&
            !(await isCompatibleAppliedMigration(client, name, existing.rows[0].checksum, checksum)))
          throw new Error(`Applied migration changed: ${name}`);
        continue;
      }
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query(
          "INSERT INTO application_migrations(name,checksum) VALUES($1,$2)",
          [name, checksum],
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    }
  } finally {
    await client.query(
      "SELECT pg_advisory_unlock(hashtext('iridai-app-migrations'))",
    );
    client.release();
  }
}
