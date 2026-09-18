export const MODULES = Object.freeze([
  "security",
  "attendance_beta",
  "assessments",
  "obe",
]);
export const ACADEMIC_MODULES = Object.freeze([
  "attendance_beta",
  "assessments",
  "obe",
]);
export function isActiveEntitlement(row, now = new Date()) {
  const time = now.getTime();
  return (
    row.status === "active" &&
    new Date(row.starts_at).getTime() <= time &&
    (!row.ends_at || new Date(row.ends_at).getTime() > time)
  );
}
export function selectMembership(memberships, organizationId) {
  return organizationId
    ? memberships.find((x) => x.organizationId === organizationId) || null
    : memberships[0] || null;
}
