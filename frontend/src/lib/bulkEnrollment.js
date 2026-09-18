export function identityFromFilename(filename) {
  const stem = String(filename || '').replace(/\.[^/.]+$/, '');
  const [registration, ...nameParts] = stem.split('__');
  return {
    registrationNumber: (registration || '').trim().toUpperCase(),
    name: nameParts.join('__').replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).trim(),
  };
}

export function validBulkIdentity(item) {
  return /^[A-Z0-9][A-Z0-9_/-]{1,79}$/.test(item.registrationNumber || '') && Boolean(item.name?.trim());
}
