const PERMANENT_DELETION_MESSAGE =
  'Direct organization deletion is disabled. Suspend the organization, export its data, then use permanent deletion after 30 days.';

export function permanentOrganizationDeletionDenied() {
  return Object.freeze({
    allowed: false,
    status: 409,
    message: PERMANENT_DELETION_MESSAGE,
  });
}

export function validateOrganizationSuspension(body, organizationName) {
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
  const confirmation = typeof body?.confirmation === 'string' ? body.confirmation.trim() : '';
  if (reason.length < 10 || reason.length > 500) {
    throw new Error('A suspension reason between 10 and 500 characters is required.');
  }
  if (!organizationName || confirmation !== organizationName) {
    throw new Error('Type the exact organization name to confirm suspension.');
  }
  return Object.freeze({ reason, confirmation });
}
