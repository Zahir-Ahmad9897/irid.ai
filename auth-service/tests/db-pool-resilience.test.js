import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { controlDb, keepPoolAlive, runtimeDb } from '../src/db.js';

test('a dropped idle database connection does not crash the auth service', (t) => {
  // Regression (2026-11-30): PostgreSQL crash recovery reset idle connections,
  // pg emitted 'error' on the pool with no listener, and Node exited.
  const logged = t.mock.method(console, 'error', () => {});
  for (const pool of new Set([runtimeDb, controlDb])) {
    assert.ok(pool.listenerCount('error') >= 1);
    const reset = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
    assert.doesNotThrow(() => pool.emit('error', reset));
  }
  assert.ok(logged.mock.callCount() >= 1);
  const [message, details] = logged.mock.calls[0].arguments;
  assert.equal(message, 'database_idle_connection_lost');
  assert.deepEqual(Object.keys(details).sort(), ['code', 'pool']);
});

test('keepPoolAlive adds one listener and keeps an existing one', () => {
  const pool = new EventEmitter();
  keepPoolAlive(pool, 'test');
  keepPoolAlive(pool, 'test');
  assert.equal(pool.listenerCount('error'), 1);
  const owned = new EventEmitter();
  const existing = () => {};
  owned.on('error', existing);
  keepPoolAlive(owned, 'test');
  assert.deepEqual(owned.listeners('error'), [existing]);
});
