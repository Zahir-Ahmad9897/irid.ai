export function canManageAcademicScheduling(membership) {
  return membership?.role === 'department_admin' && membership.attendanceEnabled === true;
}
