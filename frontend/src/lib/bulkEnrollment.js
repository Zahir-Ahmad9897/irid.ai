export function identityFromFilename(filename) {
  const stem = String(filename || '').replace(/\.[^/.]+$/, '');
  const [registration, ...nameParts] = stem.split('__');
  return {
    registrationNumber: (registration || '').trim().toUpperCase(),
    name: nameParts.join('__').replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).trim(),
  };
}

export function validBulkIdentity(item) {
  const identifier = String(item.registrationNumber || '').trim();
  return (!identifier || /^[A-Z0-9][A-Z0-9_/-]{1,79}$/.test(identifier)) && Boolean(item.name?.trim());
}

export function validBulkCandidate(item) {
  const hasFacultyCredentials = Boolean(item.email?.trim() || item.password || item.confirmPassword);
  const facultyCredentialsValid = item.personType !== 'faculty' || !hasFacultyCredentials || (
    Boolean(item.email?.trim()) && (item.password || '').length >= 12 && item.password === item.confirmPassword
  );

  return (
    validBulkIdentity(item) &&
    ['student', 'faculty'].includes(item.personType) &&
    Boolean(item.departmentId) &&
    (item.personType === 'faculty' || (Boolean(item.semesterId) && Boolean(item.batchNumber?.trim()) && Array.isArray(item.courseOfferingIds) && item.courseOfferingIds.length > 0)) &&
    facultyCredentialsValid
  );
}

// A18: name the fields a candidate still needs, in the same terms as the
// editor, so each row shows its own next correction.
export function missingBulkFields(item) {
  const missing = [];
  const identifier = String(item.registrationNumber || '').trim();
  if (!item.name?.trim()) missing.push('name');
  if (identifier && !/^[A-Z0-9][A-Z0-9_/-]{1,79}$/.test(identifier)) missing.push('valid ID');
  if (!['student', 'faculty'].includes(item.personType)) missing.push('person type');
  if (!item.departmentId) missing.push('department');
  if (item.personType === 'student') {
    if (!item.semesterId) missing.push('semester');
    if (!item.batchNumber?.trim()) missing.push('batch');
    if (!Array.isArray(item.courseOfferingIds) || !item.courseOfferingIds.length) missing.push('course offerings');
  }
  if (item.personType === 'faculty' && (item.email?.trim() || item.password || item.confirmPassword)) {
    if (!item.email?.trim()) missing.push('login email');
    if ((item.password || '').length < 12) missing.push('12+ character password');
    else if (item.password !== item.confirmPassword) missing.push('matching password');
  }
  return missing;
}

export function candidateKey(file) {
  return `${file?.name || ''}:${file?.size || 0}:${file?.lastModified || 0}`;
}

export function semestersForDepartment(semesters, departmentId) {
  return (semesters || []).filter((semester) => semester.departmentId === departmentId);
}

export function duplicateRegistrationNumbers(items) {
  const counts = new Map();
  for (const item of items || []) {
    if (item.status === 'done') continue;
    const value = String(item.registrationNumber || '').trim().toUpperCase();
    if (value) counts.set(value, (counts.get(value) || 0) + 1);
  }
  return new Set([...counts].filter(([, count]) => count > 1).map(([value]) => value));
}
