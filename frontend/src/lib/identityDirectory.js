export function combineIdentityDirectory(identities = [], teachers = []) {
  const enrolledPersonIds = new Set(
    identities.map((identity) => identity.person_id).filter(Boolean).map(String),
  );

  const registeredFaculty = teachers
    .filter((teacher) => teacher.personId && !enrolledPersonIds.has(String(teacher.personId)))
    .map((teacher) => ({
      id: `faculty-${teacher.personId}`,
      person_id: teacher.personId,
      name: teacher.name,
      person_type: 'faculty',
      department: teacher.departmentName,
      department_code: teacher.departmentCode,
      specialization: teacher.specialization,
      email: teacher.email,
      created_at: teacher.createdAt,
      biometric_enrolled: false,
    }));

  return [
    ...identities.map((identity) => ({ ...identity, biometric_enrolled: true })),
    ...registeredFaculty,
  ].sort((a, b) => new Date(b.enrolled_at || b.created_at || 0) - new Date(a.enrolled_at || a.created_at || 0));
}
