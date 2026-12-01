// FR-SAAS-LIMITS-001: application-side check of seat (maxUsers) and course
// (maxCourses) limits so the administrator sees a clear message before any
// account is created. Migration 144 enforces the same limits in PostgreSQL as
// the race-safe backstop; subscriptionLimitMessage turns that error into the
// same clear message.

const COUNTS = Object.freeze({
  maxUsers: { label: 'users', sql: 'SELECT COUNT(*)::integer AS used FROM member WHERE "organizationId"=$1' },
  maxCourses: { label: 'active courses', sql: 'SELECT COUNT(*)::integer AS used FROM courses WHERE organization_id=$1 AND archived_at IS NULL' },
});

export function limitReachedMessage(key, limit) {
  return `The subscription allows ${limit} ${COUNTS[key].label}, and that limit has been reached. Archive unused ${key === 'maxUsers' ? 'accounts' : 'courses'} or ask the platform administrator to raise the limit.`;
}

/** Returns a message when adding `adding` more would exceed the limit, otherwise null. */
export async function subscriptionLimitProblem(database, organizationId, key, adding = 1) {
  if (!COUNTS[key]) throw new Error(`Unknown subscription limit ${key}.`);
  const limit = (await database.query('SELECT subscription_limit_value($1,$2) AS value', [organizationId, key])).rows[0]?.value;
  if (limit === null || limit === undefined) return null;
  const used = (await database.query(COUNTS[key].sql, [organizationId])).rows[0].used;
  return used + adding > limit ? limitReachedMessage(key, limit) : null;
}

/** Maps the migration-144 trigger error (possibly wrapped by Better Auth) to a clear message. */
export function subscriptionLimitMessage(cause) {
  const text = [cause?.message, cause?.cause?.message, cause?.body?.message].filter(Boolean).join(' ');
  const match = /SUBSCRIPTION_LIMIT (maxUsers|maxCourses): the subscription allows (\d+)/.exec(text);
  return match ? limitReachedMessage(match[1], Number(match[2])) : null;
}
