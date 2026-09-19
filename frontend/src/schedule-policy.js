function localDate(year, month, day) {
  return new Date(year, month, day, 0, 0, 0, 0);
}

export function nextClassDate(dayOfWeek, effectiveFrom, followingOccurrence = false, now = new Date()) {
  const today = localDate(now.getFullYear(), now.getMonth(), now.getDate());
  const [year, month, day] = String(effectiveFrom).slice(0, 10).split('-').map(Number);
  const firstValid = localDate(year, month - 1, day);
  const date = firstValid > today ? firstValid : new Date(today);
  const browserDay = dayOfWeek === 7 ? 0 : dayOfWeek;
  date.setDate(date.getDate() + ((browserDay - date.getDay() + 7) % 7));
  if (followingOccurrence && date.getTime() <= today.getTime()) date.setDate(date.getDate() + 7);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function classStartValidation({ actualStart, actualEnd, changed, overrideReason }) {
  const start = new Date(actualStart);
  const end = new Date(actualEnd);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 'Choose a valid start and end time.';
  if (end <= start) return 'Class end time must be later than the start time.';
  if (changed && !overrideReason?.trim()) return 'Please write a short reason for changing the room or time.';
  return '';
}
