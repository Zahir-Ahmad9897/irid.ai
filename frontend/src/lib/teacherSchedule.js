// FR-TEACH-SCHEDULE-UI-001: search and the short list on My teaching schedule.

export const WEEKDAYS = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

// Classes shown before "Show all"; a running class is always shown.
export const CLASS_PREVIEW_COUNT = 5;

const normalize = (value) => String(value ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

/** True when every word of the query appears in the class's course, section, semester, room or day. */
export function matchesClassSearch(entry, query) {
  const words = normalize(query).split(' ').filter(Boolean);
  if (!words.length) return true;
  const text = normalize([
    entry.courseCode, entry.courseTitle, entry.department, `semester ${entry.semester}`,
    `section ${entry.sectionCode}`, entry.roomCode, entry.roomName, WEEKDAYS[entry.dayOfWeek],
  ].join(' '));
  return words.every((word) => text.includes(word));
}

/**
 * The classes to show: all matches while searching or when expanded;
 * otherwise the first CLASS_PREVIEW_COUNT plus any class that is running now.
 */
export function visibleClasses(timetable, { query = '', showAll = false, limit = CLASS_PREVIEW_COUNT } = {}) {
  const matches = timetable.filter((entry) => matchesClassSearch(entry, query));
  if (showAll || normalize(query)) return { shown: matches, matches: matches.length, hidden: 0 };
  const shown = matches.filter((entry, index) => index < limit || entry.sessionState === 'active');
  return { shown, matches: matches.length, hidden: matches.length - shown.length };
}
