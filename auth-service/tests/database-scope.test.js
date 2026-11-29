import test from 'node:test';
import assert from 'node:assert/strict';
import { scopedDatabase, withControlDatabase, withDatabaseScope } from '../src/database-scope.js';

test('concurrent tenant requests set local scope and control access stays explicit', async () => {
  const calls = [];
  function pool(name) {
    return { async connect() {
      return { async query(sql, params) { calls.push({ name, sql, params }); return { rows: [] }; },
        release(destroy) { calls.push({ name, release: true, destroy }); } };
    } };
  }
  const db = scopedDatabase(pool('runtime'), pool('control'));
  await Promise.all(['org-a', 'org-b'].map((tenant) => withDatabaseScope(tenant, async () => {
    await Promise.resolve();
    await db.query('SELECT * FROM people');
  })));
  assert.deepEqual(calls.filter((call) => call.params).map((call) => call.params[0]).sort(), ['org-a', 'org-b']);
  assert.ok(calls.every((call) => call.name === 'runtime'));
  calls.length = 0;
  await withControlDatabase(() => db.query('SELECT * FROM organization'));
  assert.equal(calls[0].name, 'control');
  calls.length = 0;
  await db.query('SELECT 1');
  assert.equal(calls[0].name, 'runtime');
  assert.throws(() => withDatabaseScope('', () => {}), /scope/);
});

test('abandoned tenant transactions are destroyed instead of reused', async () => {
  let destroyed;
  const pool = { async connect() { return { async query() {}, release(flag) { destroyed = flag; } }; } };
  const db = scopedDatabase(pool, pool);
  await withDatabaseScope('org-a', async () => {
    const client = await db.connect();
    await client.query('BEGIN');
    client.release();
  });
  assert.equal(destroyed, true);
});

test('shared helpers join the active transaction and scope errors are sanitized', async () => {
  let connections = 0;
  const statements = [];
  const pool = { async connect() {
    connections += 1;
    return { async query(sql) {
      statements.push(sql);
      if (sql === 'DENIED') throw Object.assign(new Error('private table and policy details'), { code: '42501' });
      return { rows: [] };
    }, release() {} };
  } };
  const db = scopedDatabase(pool, pool);
  await withDatabaseScope('org-a', async () => {
    const client = await db.connect();
    await client.query('BEGIN');
    await db.query('SELECT helper');
    assert.equal(connections, 1);
    await assert.rejects(db.query('DENIED'), { message: 'Operation is outside your organization scope.', status: 403 });
    await client.query('ROLLBACK'); client.release();
    await db.query('SELECT after rollback');
    assert.equal(connections, 2);
  });
  assert.ok(statements.includes('ROLLBACK'));
});

test('a failed rollback destroys the connection so its tenant cannot leak to the pool', async () => {
  let destroyed;
  const pool = { async connect() { return { async query(sql) {
    if (sql === 'DENIED' || sql === 'ROLLBACK') throw new Error('synthetic failure');
    return { rows: [] };
  }, release(flag) { destroyed = flag; } }; } };
  const db = scopedDatabase(pool, pool);
  await assert.rejects(withDatabaseScope('org-a', () => db.query('DENIED')), /synthetic failure/);
  assert.equal(destroyed, true);
});
