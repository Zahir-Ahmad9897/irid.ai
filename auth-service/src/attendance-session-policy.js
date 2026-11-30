import { isProductionRuntime } from './runtime-config.js';

const MAX_FUTURE_START_MS = 5 * 60 * 1000;
const MAX_CLASS_DURATION_MS = 4 * 60 * 60 * 1000;

export class AttendanceSessionPolicyError extends Error {}

// Single fallback when an organization has not saved its own timezone.
export const DEFAULT_ORGANIZATION_TIMEZONE = 'Asia/Karachi';
// A room camera's edge node must have reported within this window to start a class on it.
export const EDGE_DEVICE_ONLINE_WINDOW_MINUTES = 5;
// A camera-accepted student first seen later than this after the class start is drafted as late.
export const LATE_ARRIVAL_GRACE_MINUTES = 10;
export const MAX_ATTENDANCE_REASON_LENGTH = 500;
export const REASON_REQUIRED_STATUSES = new Set(['late', 'excused']);

/** Test mode is opt-in only (ATTENDANCE_TEST_MODE=true) and never active in production. */
export function attendanceTestingEnabled(environment = process.env) {
  return environment.ATTENDANCE_TEST_MODE === 'true' && !isProductionRuntime(environment);
}

/** A non-browser room camera is driven by an SSMS edge node that must be online. */
export function assertRoomCameraReachable(camera, edgeDevice, now = new Date()) {
  if (!camera || camera.sourceType === 'browser') return true;
  const name = camera.name || 'The room camera';
  if (!edgeDevice) {
    throw new AttendanceSessionPolicyError(`${name} has no paired edge device, so it cannot record attendance. Use your device camera or ask an admin to check the camera.`);
  }
  const seen = edgeDevice.lastSeenAt ? new Date(edgeDevice.lastSeenAt) : null;
  const fresh = seen && Number.isFinite(seen.getTime()) && now.getTime() - seen.getTime() <= EDGE_DEVICE_ONLINE_WINDOW_MINUTES * 60_000;
  if (!fresh) {
    const when = seen && Number.isFinite(seen.getTime()) ? `last seen ${seen.toISOString()}` : 'never seen';
    throw new AttendanceSessionPolicyError(`The room camera's edge device is offline (${when}). Use your device camera or ask an admin to check the camera.`);
  }
  return true;
}

/** Refuses a class on a weekday the timetable entry does not schedule (ISO 1=Monday..7=Sunday). */
export function validateScheduledWeekday({ entryDayOfWeek, actualDayOfWeek }) {
  const names = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const scheduled = Number(entryDayOfWeek);
  const actual = Number(actualDayOfWeek);
  if (!Number.isInteger(scheduled) || scheduled !== actual) {
    throw new AttendanceSessionPolicyError(`This class is timetabled for ${names[scheduled] || 'another day'}, not ${names[actual] || 'today'}. Start it on its timetabled day, or ask an administrator to schedule a make-up class.`);
  }
  return true;
}

/**
 * Server-side reason rule for teacher review (mirrors the client pre-check):
 * late/excused, and present without an accepted camera match, need a reason.
 * Only a changed status is checked: an unchanged one keeps its earlier reason,
 * so a late status the system drafted from camera evidence needs none.
 * Returns { reason } (the reason to store) or { rule, error }.
 */
export function attendanceReviewReason(item, current, label = 'this student') {
  const supplied = typeof item?.reason === 'string' ? item.reason.trim() : '';
  if (supplied.length > MAX_ATTENDANCE_REASON_LENGTH) {
    return { rule: 'reason_too_long', error: `The reason for ${label} must be ${MAX_ATTENDANCE_REASON_LENGTH} characters or fewer.` };
  }
  // An unchanged status was either drafted by the system or already passed this rule.
  if (current && item.status === current.status) return { reason: supplied || current.review_reason || null };
  const withoutEvidence = item.status === 'present' && current?.evidence_status !== 'live_match';
  if (supplied || (!REASON_REQUIRED_STATUSES.has(item.status) && !withoutEvidence)) return { reason: supplied || null };
  return withoutEvidence
    ? { rule: 'reason_required_without_camera_match', error: `Add a reason for marking ${label} present: the camera did not accept a live match.` }
    : { rule: 'reason_required_for_status', error: `Add a reason for marking ${label} ${item.status}.` };
}

export function validateActiveClassWindow({ actualStart, actualEnd, now = new Date() }) {
  const start = actualStart instanceof Date ? actualStart : new Date(actualStart);
  const end = actualEnd instanceof Date ? actualEnd : new Date(actualEnd);
  const clock = now instanceof Date ? now : new Date(now);
  if (![start, end, clock].every((value) => Number.isFinite(value.getTime()))) throw new AttendanceSessionPolicyError('Choose a valid class start and end time.');
  if (end <= start) throw new AttendanceSessionPolicyError('Class end time must be later than the start time.');
  if (start.getTime() > clock.getTime() + MAX_FUTURE_START_MS) throw new AttendanceSessionPolicyError('A camera session can start at most 5 minutes early. Start it when the class is about to begin.');
  if (end <= clock) throw new AttendanceSessionPolicyError('This class window has already ended. Choose the current class time.');
  if (end.getTime() - start.getTime() > MAX_CLASS_DURATION_MS) throw new AttendanceSessionPolicyError('An attendance camera session cannot run longer than 4 hours.');
  return { start, end };
}

export function selectAttendanceCamera(cameras, captureMode) {
  if (captureMode === 'teacher_device') return null;
  if (captureMode !== 'room_camera') throw new AttendanceSessionPolicyError('Choose the room camera or this device camera.');
  if (cameras.length === 0) throw new AttendanceSessionPolicyError('This room has no enabled attendance camera. Choose another room or use this device camera.');
  if (cameras.length > 1) throw new AttendanceSessionPolicyError('This room has multiple enabled attendance cameras. Ask an administrator to leave exactly one enabled camera.');
  return cameras[0];
}

export function validateActiveTeachingDay({ actualDayOfWeek, activeWeekdays, actualDate, effectiveFrom, effectiveUntil }) {
  const day = Number(actualDayOfWeek);
  const active = Array.isArray(activeWeekdays) ? activeWeekdays.map(Number) : [];
  if (!Number.isInteger(day) || !active.includes(day)) throw new AttendanceSessionPolicyError('Classes can start only on this semester’s active teaching days.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(actualDate) || actualDate < effectiveFrom || (effectiveUntil && actualDate > effectiveUntil)) {
    throw new AttendanceSessionPolicyError('The class date is outside this timetable period.');
  }
  return true;
}

function timeMinutes(value) {
  const match = /^(\d{2}):(\d{2})/.exec(String(value || ''));
  if (!match) return NaN;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function validateTeachingHours({ actualStartTime, actualEndTime, dayStart, dayEnd, breakStart, breakDurationMinutes }) {
  const start = timeMinutes(actualStartTime);
  const end = timeMinutes(actualEndTime);
  const opens = timeMinutes(dayStart);
  const closes = timeMinutes(dayEnd);
  const pause = timeMinutes(breakStart);
  const pauseEnd = pause + Number(breakDurationMinutes);
  if (![start, end, opens, closes, pause, pauseEnd].every(Number.isFinite)) {
    throw new AttendanceSessionPolicyError('The institution teaching hours are not configured correctly.');
  }
  if (end <= start) throw new AttendanceSessionPolicyError('Class end time must be later than the start time.');
  if (start < opens || end > closes) {
    throw new AttendanceSessionPolicyError(`Choose a class time between ${String(dayStart).slice(0, 5)} and ${String(dayEnd).slice(0, 5)}.`);
  }
  if (start < pauseEnd && end > pause) {
    throw new AttendanceSessionPolicyError('A class cannot overlap the institution break. Choose a time before or after the break.');
  }
  return true;
}
