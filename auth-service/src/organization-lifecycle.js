const PERMANENT_DELETION_MESSAGE =
  'Permanent organization deletion is disabled. Suspend the organization through the governed lifecycle workflow instead.';

export function permanentOrganizationDeletionDenied() {
  return Object.freeze({
    allowed: false,
    status: 409,
    message: PERMANENT_DELETION_MESSAGE,
  });
}
