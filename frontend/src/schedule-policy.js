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

export function classStartValidation({ actualStart, actualEnd, changed, overrideReason, now, daySettings }) {
  const start = new Date(actualStart);
  const end = new Date(actualEnd);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 'Choose a valid start and end time.';
  if (end <= start) return 'Class end time must be later than the start time.';
  if (now) {
    const clock = now instanceof Date ? now : new Date(`${String(now).slice(0, 16)}:00Z`);
    const comparableStart = now instanceof Date ? start : new Date(`${String(actualStart).slice(0, 16)}:00Z`);
    const comparableEnd = now instanceof Date ? end : new Date(`${String(actualEnd).slice(0, 16)}:00Z`);
    if (comparableStart.getTime() > clock.getTime() + 5 * 60_000) return 'The camera can start at most 5 minutes before class.';
    if (comparableEnd <= clock) return 'This class time has already ended.';
  }
  if (end.getTime() - start.getTime() > 4 * 60 * 60_000) return 'A class camera session cannot run longer than 4 hours.';
  if (daySettings) {
    const minutes = (value) => Number(String(value).slice(0, 2)) * 60 + Number(String(value).slice(3, 5));
    const startMinutes = start.getHours() * 60 + start.getMinutes();
    const endMinutes = end.getHours() * 60 + end.getMinutes();
    const dayStart = minutes(daySettings.dayStart);
    const dayEnd = minutes(daySettings.dayEnd);
    const breakStart = minutes(daySettings.breakStart);
    const breakEnd = breakStart + Number(daySettings.breakDurationMinutes);
    if (startMinutes < dayStart || endMinutes > dayEnd) return `Choose a class time between ${String(daySettings.dayStart).slice(0, 5)} and ${String(daySettings.dayEnd).slice(0, 5)}.`;
    if (startMinutes < breakEnd && endMinutes > breakStart) return 'A class cannot overlap the institution break. Choose a time before or after the break.';
  }
  if (changed && !overrideReason?.trim()) return 'Please write a short reason for changing the room or time.';
  return '';
}

export function currentClassWindow(durationMinutes, now = new Date()) {
  const fromOrganizationClock = !(now instanceof Date);
  const current = fromOrganizationClock
    ? new Date(`${String(now).slice(0, 16)}:00Z`)
    : now;
  const localValue = (date) => {
    if (fromOrganizationClock) return date.toISOString().slice(0, 16);
    const offset = date.getTimezoneOffset() * 60_000;
    return new Date(date.getTime() - offset).toISOString().slice(0, 16);
  };
  const minutes = Number.isFinite(durationMinutes) && durationMinutes > 0 ? durationMinutes : 60;
  return {
    start: localValue(current),
    end: localValue(new Date(current.getTime() + minutes * 60_000)),
  };
}
