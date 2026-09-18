import { readdir, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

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
        if (existing.rows[0].checksum !== checksum)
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
