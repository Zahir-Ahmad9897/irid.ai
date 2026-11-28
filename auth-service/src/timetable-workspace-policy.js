// Collection bounds shared with the trusted gateway (backend/api/routers/
// platform_gateway.py TIMETABLE_COLLECTION_LIMITS). `semesters` matches the
// solver's active-batch bound so a saved workspace can always be generated.
export const TIMETABLE_WORKSPACE_LIMITS = Object.freeze({ departments: 50, semesters: 64, sections: 1400, courses: 3000, teachers: 2000, assignments: 10000, rooms: 2000 });
export const TIMETABLE_WORKSPACE_MAX_BYTES = 1_500_000;
export const TIMETABLE_WORKSPACE_COLLECTIONS = Object.keys(TIMETABLE_WORKSPACE_LIMITS);

const collectionLabel = (key) => ({ semesters: 'active semesters', rooms: 'rooms and labs', assignments: 'teacher-course assignments' })[key] || key;

/**
 * Structural validation for a saved draft (FR-TIMETABLE-002).
 *
 * A workspace is persisted while the client is still filling it in, so this
 * only guards what the storage and the editor rely on: an object with bounded
 * collections of uniquely identified records and a day-settings object.
 * Completeness is reported separately by validateTimetableWorkspace and is
 * enforced by the gateway at generation time.
 */
export function validateTimetableWorkspaceDraft(workspace) {
  if (!workspace || Array.isArray(workspace) || typeof workspace !== 'object') return 'A timetable workspace object is required.';
  for (const [key, maximum] of Object.entries(TIMETABLE_WORKSPACE_LIMITS)) {
    const items = workspace[key];
    if (!Array.isArray(items)) return `${collectionLabel(key)} must be a list.`;
    if (items.length > maximum) return `Too many ${collectionLabel(key)} (${items.length}); the limit is ${maximum}. Remove some records or ask for a reviewed quota change.`;
    const ids = new Set();
    for (const item of items) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return `Every record in ${collectionLabel(key)} must be an object.`;
      const id = typeof item.id === 'string' || typeof item.id === 'number' ? String(item.id) : '';
      if (!id || ids.has(id)) return `Every record in ${collectionLabel(key)} requires a unique identifier.`;
      ids.add(id);
    }
  }
  if (workspace.daySettings !== undefined && (!workspace.daySettings || typeof workspace.daySettings !== 'object' || Array.isArray(workspace.daySettings))) return 'Day settings must be an object.';
  if (workspace.institutionName !== undefined && (typeof workspace.institutionName !== 'string' || workspace.institutionName.length > 160)) return 'The institution name must be text of at most 160 characters.';
  return null;
}

export function validateTimetableWorkspace(workspace) {
  const draftError = validateTimetableWorkspaceDraft(workspace);
  if (draftError) return draftError;
  const uniqueIds = (items, label) => {
    const ids = items.map((item) => String(item?.id || ''));
    if (ids.some((id) => !id) || new Set(ids).size !== ids.length) throw new Error(`${label} require unique identifiers.`);
    return new Set(ids);
  };
  try {
    const departmentIds = uniqueIds(workspace.departments, 'Departments');
    const semesterIds = uniqueIds(workspace.semesters, 'Semesters');
    const sectionIds = uniqueIds(workspace.sections, 'Sections');
    const courseIds = uniqueIds(workspace.courses, 'Courses');
    const teacherIds = uniqueIds(workspace.teachers, 'Teachers');
    uniqueIds(workspace.rooms, 'Rooms');
    if (workspace.departments.some((item) => !String(item.name || '').trim() || !String(item.code || '').trim())) return 'Every department requires a name and code.';
    if (workspace.semesters.some((item) => !departmentIds.has(String(item.departmentId)) || !Number.isInteger(Number(item.number)) || Number(item.number) < 1 || Number(item.number) > 14 || !Array.isArray(item.activeWeekdays) || !item.activeWeekdays.length || item.activeWeekdays.some((day) => !Number.isInteger(Number(day)) || Number(day) < 1 || Number(day) > 7) || new Set(item.activeWeekdays.map(Number)).size !== item.activeWeekdays.length)) return 'Every semester requires a department, a number from 1 to 14, and unique active weekdays.';
    if (workspace.sections.some((item) => !semesterIds.has(String(item.semesterId)) || !String(item.code || '').trim() || !Number.isInteger(Number(item.studentCount)) || Number(item.studentCount) < 1)) return 'Every section requires a semester, code, and positive student count.';
    if (workspace.courses.some((item) => !departmentIds.has(String(item.departmentId)) || !String(item.name || '').trim() || !String(item.code || '').trim() || !Number.isInteger(Number(item.semesterNumber)) || Number(item.semesterNumber) < 1 || Number(item.semesterNumber) > 14 || !['lecture','lab'].includes(item.type) || !Number.isFinite(Number(item.sessionHours)) || Number(item.sessionHours) < 0.5 || Number(item.sessionHours) > 3 || Number(item.sessionHours) * 2 % 1 || !Number.isInteger(Number(item.sessionsPerWeek)) || Number(item.sessionsPerWeek) < 1 || Number(item.sessionsPerWeek) > 7)) return 'Every course requires valid department, semester, type, session duration, and weekly frequency values.';
    if (workspace.teachers.some((item) => !departmentIds.has(String(item.departmentId)) || !String(item.name || '').trim() || !['primary','secondary-capable'].includes(item.schedulingType))) return 'Every teacher requires a name, department, and valid scheduling type.';
    const validTime = (value) => /^([01]\d|2[0-3]):(00|30)$/.test(String(value || ''));
    const timeMinutes = (value) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
    if (workspace.teachers.some((item) => {
      const start = item.preferredStart || ''; const end = item.preferredEnd || '';
      return Boolean(start) !== Boolean(end) || (start && (!validTime(start) || !validTime(end) || timeMinutes(start) >= timeMinutes(end)))
        || !['low','medium','high','maximum'].includes(item.preferencePriority || 'low');
    })) return 'Teacher preferences require a complete 30-minute start/end window and a valid priority.';
    if (workspace.rooms.some((item) => !departmentIds.has(String(item.departmentId)) || !String(item.name || '').trim() || !['lecture','lab'].includes(item.type) || !Number.isInteger(Number(item.capacity)) || Number(item.capacity) < 1)) return 'Every room or lab requires a department, name, type, and positive capacity.';
    for (const assignment of workspace.assignments) {
      const teacher = workspace.teachers.find((item) => String(item.id) === String(assignment.teacherId));
      const course = workspace.courses.find((item) => String(item.id) === String(assignment.courseId));
      const semester = workspace.semesters.find((item) => String(item.id) === String(assignment.semesterId));
      const section = assignment.sectionId ? workspace.sections.find((item) => String(item.id) === String(assignment.sectionId)) : null;
      if (!teacherIds.has(String(assignment.teacherId)) || !courseIds.has(String(assignment.courseId)) || !semesterIds.has(String(assignment.semesterId)) || !['primary','secondary'].includes(assignment.role)) return 'Every teacher-course assignment must reference a valid teacher, course, semester, and role.';
      if (assignment.sectionId && (!sectionIds.has(String(assignment.sectionId)) || section?.semesterId !== semester.id)) return 'An assigned section must belong to the selected semester.';
      const teacherIsVisiting = teacher.departmentId !== semester.departmentId;
      const courseIsBorrowed = course.departmentId !== semester.departmentId;
      if (assignment.role === 'primary' && (teacherIsVisiting || courseIsBorrowed || Number(course.semesterNumber) !== Number(semester.number))) return 'Primary assignments require the teacher, course, and selected semester to belong to the same department and level.';
      if (assignment.role === 'secondary' && !teacherIsVisiting && !courseIsBorrowed) return 'Secondary assignments must borrow a teacher, offer another department course, or both.';
      if (assignment.role === 'secondary' && teacherIsVisiting && teacher.schedulingType !== 'secondary-capable') return 'A visiting teacher must be marked secondary-capable.';
    }
    const settings = workspace.daySettings || {};
    const minutes = (value) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || '')) ? Number(String(value).slice(0,2)) * 60 + Number(String(value).slice(3)) : NaN;
    const dayStart = minutes(settings.dayStart); const dayEnd = minutes(settings.dayEnd); const breakStart = minutes(settings.breakStart); const duration = Number(settings.breakDurationMinutes);
    if (![dayStart,dayEnd,breakStart,duration].every(Number.isFinite) || dayStart >= breakStart || breakStart + duration >= dayEnd || duration < 30 || duration > 180 || duration % 30) return 'Day settings require a valid start, end, and 30-minute break interval inside the teaching day.';
    if (workspace.teachers.some((item) => item.preferredStart && (timeMinutes(item.preferredStart) < dayStart || timeMinutes(item.preferredEnd) > dayEnd))) return 'Teacher preference windows must stay inside the configured teaching day.';
  } catch (cause) { return cause.message; }
  return null;
}
