import test from 'node:test';
import assert from 'node:assert/strict';
import { assertRuntimeDatabaseRole, runtimeDb, controlDb } from '../src/db.js';

test('production rejects owner, bypass, superuser and inherited privileged runtime roles', async (t) => {
  const previous = { node: process.env.NODE_ENV, control: process.env.CONTROL_DATABASE_URL };
  t.after(() => {
    for (const [key, value] of [['NODE_ENV', previous.node], ['CONTROL_DATABASE_URL', previous.control]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  process.env.NODE_ENV = 'production';
  process.env.CONTROL_DATABASE_URL = 'postgresql://synthetic/unused';
  let flags = { rolsuper: false, rolbypassrls: false, owns_tables: false, privileged_membership: false, can_create_in_schema: false, owns_database: false };
  let controlAllowed = true;
  let incomplete = false;
  const query = async sql => ({ rows: sql.includes('AS allowed') ? [{ allowed: controlAllowed }]
    : sql.includes('AS incomplete') ? [{ incomplete }] : [flags] });
  t.mock.method(runtimeDb, 'query', query);
  if (controlDb !== runtimeDb) t.mock.method(controlDb, 'query', query);
  await assert.doesNotReject(assertRuntimeDatabaseRole());
  for (const key of Object.keys(flags)) {
    flags[key] = true;
    await assert.rejects(assertRuntimeDatabaseRole(), /non-owner/);
    flags[key] = false;
  }
  controlAllowed = false;
  await assert.rejects(assertRuntimeDatabaseRole(), /explicit RLS bypass/);
  controlAllowed = true; incomplete = true;
  await assert.doesNotReject(assertRuntimeDatabaseRole({ checkMigrations: false }));
  await assert.rejects(assertRuntimeDatabaseRole(), /migrations are incomplete/);
  delete process.env.CONTROL_DATABASE_URL;
  await assert.rejects(assertRuntimeDatabaseRole(), /separate control/);
});
