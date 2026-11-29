import { isProductionRuntime } from './runtime-config.js';

const MAX_FUTURE_START_MS = 5 * 60 * 1000;
const MAX_CLASS_DURATION_MS = 4 * 60 * 60 * 1000;

export class AttendanceSessionPolicyError extends Error {}

export function attendanceTestingEnabled(environment = process.env) {
  return !isProductionRuntime(environment) && environment.ATTENDANCE_TEST_MODE !== 'false';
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
