import { db } from './db.js';
import { expireFinishedSessions } from './attendance-lifecycle.js';

const SWEEP_INTERVAL_MS = 15_000;
let sweepRunning = false;

export async function expireFinishedClassSessions(database = db) {
  if (sweepRunning) return 0;
  sweepRunning = true;
  const client = await database.connect();
  try {
    await client.query('BEGIN');
    // Same transition as a manual stop; see attendance-lifecycle.js.
    const closed = await expireFinishedSessions(client);
    await client.query('COMMIT');
    return closed;
  } catch {
    await client.query('ROLLBACK');
    console.error('Class session expiry sweep failed.');
    return 0;
  } finally {
    client.release();
    sweepRunning = false;
  }
}

export function startClassSessionExpiryWorker() {
  void expireFinishedClassSessions();
  const timer = setInterval(() => void expireFinishedClassSessions(), SWEEP_INTERVAL_MS);
  timer.unref();
  return timer;
}
