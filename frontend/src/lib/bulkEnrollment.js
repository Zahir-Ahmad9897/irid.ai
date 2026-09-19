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

export function validBulkCandidate(item) {
  return (
    validBulkIdentity(item) &&
    ['student', 'faculty'].includes(item.personType) &&
    Boolean(item.departmentId) &&
    (item.personType === 'faculty' || Boolean(item.semesterId))
  );
}

export function candidateKey(file) {
  return `${file?.name || ''}:${file?.size || 0}:${file?.lastModified || 0}`;
}

export function semestersForDepartment(semesters, departmentId) {
  return (semesters || []).filter((semester) => semester.departmentId === departmentId);
}
