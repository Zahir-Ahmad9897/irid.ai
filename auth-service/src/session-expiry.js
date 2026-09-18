import { db } from './db.js';

const SWEEP_INTERVAL_MS = 15_000;
let sweepRunning = false;

export async function expireFinishedClassSessions() {
  if (sweepRunning) return 0;
  sweepRunning = true;
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const expired = await client.query(`
      UPDATE class_sessions
         SET state='review'
       WHERE state='active' AND actual_end <= NOW()
       RETURNING id, organization_id, department_id, started_by_user_id
    `);
    for (const session of expired.rows) {
      await client.query(
        `UPDATE attendance_records
            SET status='present', updated_at=NOW()
          WHERE session_id=$1 AND evidence_status='live_match' AND status='unresolved'`,
        [session.id],
      );
      await client.query(
        `INSERT INTO tenant_audit_events
           (organization_id,department_id,actor_user_id,action,target_type,target_id,after_values,reason)
         VALUES ($1,$2,$3,'AUTO_END_CLASS','class_session',$4,$5::jsonb,'Scheduled session end time reached')`,
        [session.organization_id, session.department_id, session.started_by_user_id, session.id, JSON.stringify({ state: 'review', endedAutomatically: true })],
      );
    }
    await client.query('COMMIT');
    return expired.rowCount;
  } catch (cause) {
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
