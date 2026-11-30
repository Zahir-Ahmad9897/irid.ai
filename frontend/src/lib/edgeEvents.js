// Pure helpers for the Edge cameras workspace (no DOM, no Vite APIs) so the
// revision-merge rule and policy validation are unit-tested directly.

export const MAX_LIVE_EVENTS = 200;
export const EDGE_CAMERA_PURPOSES = ['entrance', 'interior', 'exit', 'attendance'];

export const OUTCOME_LABELS = {
  known: 'Known',
  unknown: 'Unknown',
  review: 'Review required',
  spoof_suspected: 'Spoof suspected',
};

export const OUTCOME_FILTERS = [
  { value: '', label: 'All outcomes' },
  { value: 'known', label: OUTCOME_LABELS.known },
  { value: 'unknown', label: OUTCOME_LABELS.unknown },
  { value: 'review', label: OUTCOME_LABELS.review },
  { value: 'spoof_suspected', label: OUTCOME_LABELS.spoof_suspected },
];

export function outcomeLabel(outcome) {
  return OUTCOME_LABELS[outcome] || 'Unclassified';
}

function decidedAtMs(event) {
  const value = Date.parse(event?.decided_at || event?.captured_at || '');
  return Number.isFinite(value) ? value : 0;
}

/**
 * Upsert recognition events by `event_id`.
 *
 * A message with the same event_id and an equal or higher `revision` REPLACES
 * the earlier row (equal covers review updates, which do not bump revision);
 * a lower revision is stale and ignored. Rows are never duplicated, are kept
 * newest-first by decided_at, and are capped at `limit`.
 * @returns {Array} a new array (the input is not mutated)
 */
export function mergeEdgeEvents(rows, incoming, limit = MAX_LIVE_EVENTS) {
  const list = Array.isArray(incoming) ? incoming : [incoming];
  const byId = new Map();
  for (const row of rows || []) if (row?.event_id) byId.set(row.event_id, row);
  for (const event of list) {
    if (!event?.event_id) continue;
    const existing = byId.get(event.event_id);
    if (existing && Number(event.revision ?? 0) < Number(existing.revision ?? 0)) continue;
    byId.set(event.event_id, existing ? { ...existing, ...event } : event);
  }
  return [...byId.values()]
    .sort((a, b) => decidedAtMs(b) - decidedAtMs(a))
    .slice(0, Math.max(0, limit));
}

export function filterEdgeEvents(rows, { cameraId = '', outcome = '' } = {}) {
  return (rows || []).filter((row) => (!cameraId || row.camera_id === cameraId)
    && (!outcome || row.outcome === outcome));
}

/** Whether an event belongs in the pending review queue. */
export function isPendingReview(event) {
  return event?.review_state === 'pending';
}

/** Cameras an edge node may be registered for (management API camera shape). */
export function edgeEligibleCameras(cameras = []) {
  return cameras.filter((camera) => camera.enabled && EDGE_CAMERA_PURPOSES.includes(camera.purpose));
}

export function formatScore(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(2) : '—';
}

/** DB TIME values may arrive as "22:00:00"; the policy contract is "HH:MM". */
export function toHourMinute(value, fallback) {
  const match = /^(\d{2}):(\d{2})/.exec(String(value || ''));
  return match ? `${match[1]}:${match[2]}` : fallback;
}

export const DEFAULT_POLICY = {
  t_high: 0.4, t_low: 0.28, margin: 0.05,
  night_t_high: null, night_t_low: null, night_margin: null,
  restricted: false, alert_start: '22:00', alert_end: '06:00', shadow_mode: true,
};

/** Build editable form state (strings for numeric inputs) from a device row. */
export function policyFormFromDevice(device = {}) {
  const pick = (key) => (device[key] ?? DEFAULT_POLICY[key]);
  const text = (value) => (value === null || value === undefined ? '' : String(value));
  const night = device.night_t_high !== null && device.night_t_high !== undefined;
  return {
    t_high: text(pick('t_high')),
    t_low: text(pick('t_low')),
    margin: text(pick('margin')),
    night_enabled: night,
    night_t_high: night ? text(device.night_t_high) : '',
    night_t_low: night ? text(device.night_t_low) : '',
    night_margin: night ? text(device.night_margin) : '',
    restricted: Boolean(pick('restricted')),
    alert_start: toHourMinute(device.alert_start, DEFAULT_POLICY.alert_start),
    alert_end: toHourMinute(device.alert_end, DEFAULT_POLICY.alert_end),
    shadow_mode: device.shadow_mode === null || device.shadow_mode === undefined
      ? DEFAULT_POLICY.shadow_mode : Boolean(device.shadow_mode),
  };
}

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

function parseNumber(raw) {
  if (raw === '' || raw === null || raw === undefined) return NaN;
  const value = Number(raw);
  return Number.isFinite(value) ? value : NaN;
}

function validateBand(form, prefix, label, errors) {
  const high = parseNumber(form[`${prefix}t_high`]);
  const low = parseNumber(form[`${prefix}t_low`]);
  const margin = parseNumber(form[`${prefix}margin`]);
  if (Number.isNaN(high) || high < 0.3 || high > 0.8) errors[`${prefix}t_high`] = `${label}match threshold must be between 0.30 and 0.80.`;
  if (Number.isNaN(low) || low < 0 || low > 0.8) errors[`${prefix}t_low`] = `${label}review threshold must be between 0.00 and 0.80.`;
  else if (!Number.isNaN(high) && low >= high) errors[`${prefix}t_low`] = `${label}review threshold must be lower than the match threshold.`;
  if (Number.isNaN(margin) || margin < 0 || margin > 0.3) errors[`${prefix}margin`] = `${label}margin must be between 0.00 and 0.30.`;
  return { high, low, margin };
}

/**
 * Mirror of the backend PolicyUpdate + DecisionPolicy rules.
 * @returns {{ errors: Record<string,string>, payload: object|null }}
 */
export function validatePolicy(form) {
  const errors = {};
  const day = validateBand(form, '', '', errors);
  let night = { high: null, low: null, margin: null };
  if (form.night_enabled) night = validateBand(form, 'night_', 'Night ', errors);
  if (!TIME_PATTERN.test(form.alert_start || '')) errors.alert_start = 'Use 24-hour HH:MM.';
  if (!TIME_PATTERN.test(form.alert_end || '')) errors.alert_end = 'Use 24-hour HH:MM.';
  if (Object.keys(errors).length) return { errors, payload: null };
  return {
    errors,
    payload: {
      t_high: day.high, t_low: day.low, margin: day.margin,
      night_t_high: form.night_enabled ? night.high : null,
      night_t_low: form.night_enabled ? night.low : null,
      night_margin: form.night_enabled ? night.margin : null,
      restricted: Boolean(form.restricted),
      alert_start: form.alert_start,
      alert_end: form.alert_end,
      shadow_mode: Boolean(form.shadow_mode),
    },
  };
}

// FR-ATTEND-EDGE-010: what a reassign did to class attendance, in words.
const ATTENDANCE_REASONS = {
  spoof_suspected: 'Attendance was not marked: spoof-suspected sightings never count.',
  not_a_review_event: 'Attendance was not marked: only Review sightings can be confirmed into attendance.',
  no_attendance_session: '',
  session_closed: 'Attendance was not marked: that class is already finalized or closed. Ask an admin to correct it.',
  not_on_roster: 'Attendance was not marked: this person is not on that class roster.',
  already_recorded: 'Attendance was not changed: the camera or the teacher had already recorded this student.',
  no_person_named: '',
};

export function reviewAttendanceMessage(attendance, name = 'The student') {
  if (!attendance) return '';
  if (attendance.marked) return `${name} was marked present in the class, as reviewer-confirmed camera evidence. The teacher can still change it.`;
  return ATTENDANCE_REASONS[attendance.reason] ?? '';
}
