const MEMBERSHIP_ROLE_PRIORITY = ['owner', 'org_admin', 'department_admin', 'teacher', 'student', 'log_viewer'];

export function resolveEffectiveRole(session, accessContext) {
  if (session?.user?.role === 'super_admin') return 'super_admin';
  if (accessContext?.externalTimetable?.enabled) return 'external_user';
  const membershipRoles = new Set(
    (accessContext?.memberships || []).map((membership) => membership.role),
  );
  const role = MEMBERSHIP_ROLE_PRIORITY.find((candidate) => membershipRoles.has(candidate));
  return role === 'owner' ? 'org_admin' : role || null;
}

export function roleHomePath(role) {
  if (role === 'super_admin') return '/administration';
  if (role === 'teacher') return '/tasks';
  if (role === 'student') return '/announcements';
  if (role === 'log_viewer') return '/logs';
  if (role === 'external_user') return '/timetable';
  return '/dashboard';
}
