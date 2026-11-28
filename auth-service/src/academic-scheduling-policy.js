export const MAX_ACTIVE_SEMESTERS = 14;

export function canManageAcademicScheduling(membership) {
  return ['owner', 'org_admin', 'department_admin'].includes(membership?.role)
    && (membership.attendanceEnabled === true || membership.timetableEnabled === true);
}

export function canActivateSemester(activeCount, currentlyActive, requestedActive) {
  if (!requestedActive || currentlyActive) return true;
  return Number.isInteger(activeCount) && activeCount < MAX_ACTIVE_SEMESTERS;
}

export function canScheduleSemester(membership, organizationId) {
  return ['owner', 'org_admin'].includes(membership?.role)
    && membership.attendanceEnabled === true
    && membership.organizationId === organizationId;
}

export function semesterTypeForLevel(level) {
  const academicLevel = Number(level);
  if (!Number.isInteger(academicLevel) || academicLevel < 1 || academicLevel > 14) return null;
  return academicLevel % 2 === 1 ? 'fall' : 'spring';
}

export function validateCourseCustomization(input) {
  const code = String(input?.code || '').trim().toUpperCase();
  const title = String(input?.title || '').trim();
  const deliveryType = input?.deliveryType === 'lab' ? 'lab' : input?.deliveryType === 'lecture' ? 'lecture' : null;
  const creditHours = deliveryType === 'lab' ? 1 : Number(input?.creditHours);
  const numberOrDefault = (value, fallback) => value === undefined ? fallback
    : typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
  const sessionHours = numberOrDefault(input?.sessionHours, deliveryType === 'lab' ? 3 : creditHours === 3 ? 1.5 : creditHours);
  const sessionsPerWeek = numberOrDefault(input?.sessionsPerWeek, deliveryType === 'lecture' && creditHours === 3 ? 2 : 1);
  const schedulingMode = input?.schedulingMode === 'supervised' ? 'supervised' : input?.schedulingMode === 'timetabled' || input?.schedulingMode === undefined ? 'timetabled' : null;
  if (!/^[A-Z0-9][A-Z0-9_-]{1,15}$/.test(code)) return { error: 'Course code must contain 2 to 16 letters, numbers, underscores, or hyphens.' };
  if (!title || title.length > 200) return { error: 'Course name is required and must not exceed 200 characters.' };
  if (!deliveryType) return { error: 'Course type must be lecture or lab.' };
  if (!schedulingMode) return { error: 'Scheduling mode must be timetabled or supervised.' };
  if (!Number.isFinite(creditHours) || creditHours <= 0 || creditHours > 12) return { error: 'Credit hours must be greater than 0 and no more than 12.' };
  if (![0.5,1,1.5,2,2.5,3].includes(sessionHours)) return { error: 'Session hours must use a 30-minute step from 0.5 to 3 hours.' };
  if (!Number.isInteger(sessionsPerWeek) || sessionsPerWeek < 1 || sessionsPerWeek > 7) return { error: 'Sessions per week must be from 1 to 7.' };
  return { value: { code, title, deliveryType, schedulingMode, creditHours, sessionHours, sessionsPerWeek } };
}
