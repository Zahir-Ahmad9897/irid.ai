export function expectedCompletionYear(enrollmentYear, durationYears = 4) {
  const year = Number(enrollmentYear);
  return Number.isInteger(year) && year >= 2000 && year <= 2100 ? year + durationYears : null;
}

export function currentSemester(enrollmentYear, at = new Date(), intakeTerm = 'fall') {
  const startYear = Number(enrollmentYear);
  if (!Number.isInteger(startYear) || startYear < 2000 || startYear > 2100) return null;
  const year = at.getFullYear();
  const month = at.getMonth() + 1;
  const currentTerm = month >= 8 ? 'fall' : 'spring';
  const intakeOffset = intakeTerm === 'spring' ? 0 : 1;
  const currentOffset = currentTerm === 'fall' ? 1 : 0;
  const semester = (year - startYear) * 2 + currentOffset - intakeOffset + 1;
  return semester >= 1 && semester <= 8 ? semester : null;
}
