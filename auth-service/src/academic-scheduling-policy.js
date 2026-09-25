export const MAX_ACTIVE_SEMESTERS = 14;

export function canManageAcademicScheduling(membership) {
  return ['owner', 'org_admin', 'department_admin'].includes(membership?.role)
    && membership.attendanceEnabled === true;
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
  if (!Number.isInteger(academicLevel) || academicLevel < 1 || academicLevel > 8) return null;
  return academicLevel % 2 === 1 ? 'fall' : 'spring';
}
