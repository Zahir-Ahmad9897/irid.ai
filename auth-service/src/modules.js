export const MODULES = Object.freeze([
  "security",
  "attendance_beta",
  "assessments",
  "obe",
  "timetable",
]);
export const ACADEMIC_MODULES = Object.freeze([
  "attendance_beta",
  "assessments",
  "obe",
]);
export const SUBSCRIPTION_TIERS = Object.freeze(["starter", "standard", "enterprise"]);
// Enforced: maxUsers and maxCourses (migration 144, subscription-limits.js),
// maxCameras (management.js), maxIdentities and the recognition rate keys
// (backend). maxStorageMb is reserved: the product stores no tenant files
// (images are processed transiently), so there is nothing to measure yet.
export const LIMIT_KEYS = Object.freeze([
  "maxUsers", "maxIdentities", "maxCameras", "maxCourses", "maxStorageMb",
  "recognitionPerMinute", "recognitionBase64PerMinute", "enrollmentPerHour",
  "attendanceRecognitionPerMinute", "biometricImagesPerDay", "biometricConcurrentJobs",
]);
export function validateSubscriptionConfig(input = {}) {
  const tier = input.tier || "standard";
  if (!SUBSCRIPTION_TIERS.includes(tier)) throw new Error("Invalid subscription tier.");
  const limits = input.limits || {};
  if (!limits || Array.isArray(limits) || typeof limits !== "object") throw new Error("Subscription limits must be an object.");
  for (const [key, value] of Object.entries(limits)) {
    if (!LIMIT_KEYS.includes(key) || !Number.isInteger(value) || value < 1 || value > 10_000_000)
      throw new Error("Subscription limits must use supported positive integer values.");
  }
  const startsAt = input.startsAt ? new Date(input.startsAt) : new Date();
  const endsAt = input.endsAt ? new Date(input.endsAt) : null;
  if (Number.isNaN(startsAt.getTime()) || (endsAt && (Number.isNaN(endsAt.getTime()) || endsAt <= startsAt)))
    throw new Error("Subscription dates are invalid.");
  return { tier, limits, startsAt, endsAt };
}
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
