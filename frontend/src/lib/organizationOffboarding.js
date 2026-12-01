// FR-TENANT-OFFBOARD-001: mirrors PURGE_GRACE_DAYS in
// auth-service/src/organization-offboarding.js. The server enforces it; the
// screen only uses it to show when deletion becomes available.
export const PURGE_GRACE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Returns the date (YYYY-MM-DD) from which deletion is allowed, or null when it already is. */
export function deletionAvailableFrom(suspendedAt, now = new Date()) {
  const start = new Date(suspendedAt);
  if (!suspendedAt || Number.isNaN(start.getTime())) return 'an unknown date';
  const eligible = new Date(start.getTime() + PURGE_GRACE_DAYS * DAY_MS);
  return now < eligible ? eligible.toISOString().slice(0, 10) : null;
}
