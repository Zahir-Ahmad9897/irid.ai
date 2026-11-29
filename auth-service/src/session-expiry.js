import { controlDb as db } from './db.js';
import { expireFinishedSessions } from './attendance-lifecycle.js';
import { purgeExpiredAuthRateLimits } from './rate-limit-store.js';

const SWEEP_INTERVAL_MS = 15_000;
let sweepRunning = false;

export async function expireFinishedClassSessions(database = db) {
  if (sweepRunning) return 0;
  sweepRunning = true;
  let client;
  try {
    client = await database.connect();
    await client.query('BEGIN');
    // Transaction-scoped lock coordinates replicas without a long-lived leader.
    const lock = await client.query("SELECT pg_try_advisory_xact_lock(hashtext('iridai-class-expiry')) AS acquired");
    if (!lock.rows[0]?.acquired) {
      await client.query('ROLLBACK');
      return 0;
    }
    // Same transition as a manual stop; see attendance-lifecycle.js.
    const closed = await expireFinishedSessions(client);
    await purgeExpiredAuthRateLimits(client);
    await client.query('COMMIT');
    return closed;
  } catch {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('Class session expiry sweep failed.');
    return 0;
  } finally {
    client?.release();
    sweepRunning = false;
  }
}

export function startClassSessionExpiryWorker() {
  void expireFinishedClassSessions();
  const timer = setInterval(() => void expireFinishedClassSessions(), SWEEP_INTERVAL_MS);
  timer.unref();
  return timer;
}
