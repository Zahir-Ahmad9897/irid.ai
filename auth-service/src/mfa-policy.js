export function requiresAdminMfa(user, membership, environment = process.env) {
  return environment.REQUIRE_ADMIN_MFA === 'true' && (
    user?.role === 'super_admin'
    || String(membership?.role || '').split(',').some((role) => ['owner', 'org_admin', 'department_admin'].includes(role.trim()))
  );
}
