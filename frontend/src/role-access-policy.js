const MEMBERSHIP_ROLE_PRIORITY = ['owner', 'org_admin', 'department_admin', 'teacher', 'log_viewer'];

export function resolveEffectiveRole(session, accessContext) {
  if (session?.user?.role === 'super_admin') return 'super_admin';
  const membershipRoles = new Set(
    (accessContext?.memberships || []).map((membership) => membership.role),
  );
  const role = MEMBERSHIP_ROLE_PRIORITY.find((candidate) => membershipRoles.has(candidate));
  return role === 'owner' ? 'org_admin' : role || null;
}

export function roleHomePath(role, entitlements = {}) {
  if (role === 'super_admin') return '/administration';
  if (role === 'teacher') {
    if (entitlements.attendance_beta) return '/teaching';
    if (entitlements.obe) return '/obe';
    if (entitlements.assessments) return '/gradebook';
    return '/announcements';
  }
  if (role === 'log_viewer') return '/logs';
  return '/dashboard';
}
