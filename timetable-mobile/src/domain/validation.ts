import { DLP_POLICY } from '../config/constants';
import { isSemesterScheduled, requiredSessions, sessionIdentity } from './scope';
import { Diagnostic, Session, Workspace, canDepartmentUseRoom, toMinutes } from './types';

/**
 * Independent validation (SRS FR-RES-02, FR-GEN-04, FR-GEN-05).
 *
 * `validateWorkspace` checks records and references before generation.
 * `validateSessions` checks a draft against the current workspace; it is the
 * last word on whether a draft may be saved, edited, imported or exported.
 * `sanitizeWorkspace` (strict) guards imports; `restoreWorkspace` (lenient)
 * guards loading from device storage so a stale draft never costs resources.
 */

const validClock = (value: string) => /^([01]\d|2[0-3]):(00|30)$/.test(value);
const overlap = (a: Session, b: Session) => a.day === b.day && a.startMinutes < b.startMinutes + b.durationMinutes && b.startMinutes < a.startMinutes + a.durationMinutes;
const plural = (count: number, singular: string, pluralForm = `${singular}s`) => `${count} ${count === 1 ? singular : pluralForm}`;

export function validateWorkspace(workspace: Workspace): Diagnostic[] {
  const issues: Diagnostic[] = [];
  const push = (kind: Diagnostic['kind'], message: string, recordId?: string) => issues.push({ kind, recordId, message, cause: 'data' });
  const unique = <T extends { id: string }>(items: T[], kind: Diagnostic['kind']) => {
    const seen = new Set<string>();
    items.forEach((item) => { if (!item.id || seen.has(item.id)) push(kind, `${kind} records require unique non-empty IDs.`, item.id); seen.add(item.id); });
    return new Set(items.map((item) => item.id));
  };
  const departmentIds = unique(workspace.departments, 'department');
  const semesterIds = unique(workspace.semesters, 'semester');
  const sectionIds = unique(workspace.sections, 'section');
  const courseIds = unique(workspace.courses, 'course');
  const teacherIds = unique(workspace.teachers, 'teacher');
  unique(workspace.assignments, 'assignment');
  unique(workspace.rooms, 'room');
  const departmentLabel = (id: string) => { const department = workspace.departments.find((item) => item.id === id); return department?.code || department?.name || 'a department'; };

  if (!workspace.departments.length) push('department', 'Add at least one department.');
  workspace.departments.forEach((item) => { if (!item.code.trim() || !item.name.trim()) push('department', 'Every department needs a code and name.', item.id); });

  if (!workspace.semesters.length) push('semester', 'Add at least one active semester.');
  workspace.semesters.forEach((item) => {
    if (!departmentIds.has(item.departmentId) || !Number.isInteger(item.number) || item.number < 1 || item.number > 14 || !item.activeWeekdays.length || item.activeWeekdays.some((day) => !Number.isInteger(day) || day < 1 || day > 7) || new Set(item.activeWeekdays).size !== item.activeWeekdays.length) {
      push('semester', 'Every semester needs a department, number 1–14, and unique active weekdays.', item.id);
      return;
    }
    // A semester whose courses are assigned to "all sections" but that has no sections would silently
    // schedule nothing (SRS FR-RES-02, decision D-08). Inactive semesters are exempt (FR-RES-08).
    const needsSections = isSemesterScheduled(item) && workspace.assignments.some((assignment) => assignment.semesterId === item.id && !assignment.sectionId);
    if (needsSections && !workspace.sections.some((section) => section.semesterId === item.id)) {
      push('semester', `Semester ${item.number} of ${departmentLabel(item.departmentId)} has course assignments for all sections but no sections. Add a section or mark the semester inactive.`, item.id);
    }
  });

  if (!workspace.sections.length) push('section', 'Add at least one section.');
  workspace.sections.forEach((item) => { if (!semesterIds.has(item.semesterId) || !item.code.trim() || !Number.isInteger(item.studentCount) || item.studentCount < 1) push('section', 'Every section needs a semester, code, and positive student count.', item.id); });

  if (!workspace.courses.length) push('course', 'Add at least one course.');
  workspace.courses.forEach((item) => {
    if (!departmentIds.has(item.departmentId) || !item.code.trim() || !item.name.trim() || item.semesterNumber < 1 || item.semesterNumber > 14 || !['lecture', 'lab'].includes(item.type) || item.sessionHours < 0.5 || item.sessionHours > 3 || (item.sessionHours * 2) % 1 !== 0 || item.sessionsPerWeek < 1 || item.sessionsPerWeek > 7 || !Number.isInteger(item.sessionsPerWeek) || !Number.isFinite(item.sessionHours)) {
      push('course', `${item.code || 'A course'} has invalid values; sessions last 0.5–3 hours in 30-minute steps, 1–7 times a week.`, item.id);
    }
  });

  if (!workspace.teachers.length) push('teacher', 'Add at least one teacher.');
  workspace.teachers.forEach((item) => {
    const preferenceComplete = Boolean(item.preferredStart) === Boolean(item.preferredEnd);
    const preferenceValid = !item.preferredStart || (validClock(item.preferredStart) && validClock(item.preferredEnd) && toMinutes(item.preferredStart) < toMinutes(item.preferredEnd));
    if (!departmentIds.has(item.departmentId) || !item.name.trim() || !['primary', 'secondary-capable'].includes(item.schedulingType) ||
      !['low', 'medium', 'high', 'maximum'].includes(item.preferencePriority) || !preferenceComplete || !preferenceValid ||
      !Number.isFinite(item.maxDailyHours) || item.maxDailyHours <= 0) {
      push('teacher', `${item.name || 'A teacher'} has an invalid department, scheduling type, daily limit, or preference window.`, item.id);
    }
  });

  if (!workspace.assignments.length) push('assignment', 'Assign every scheduled course to a teacher and semester.');
  workspace.assignments.forEach((item) => {
    const teacher = workspace.teachers.find((x) => x.id === item.teacherId);
    const course = workspace.courses.find((x) => x.id === item.courseId);
    const semester = workspace.semesters.find((x) => x.id === item.semesterId);
    const section = item.sectionId ? workspace.sections.find((x) => x.id === item.sectionId) : undefined;
    if (!teacherIds.has(item.teacherId) || !courseIds.has(item.courseId) || !semesterIds.has(item.semesterId) || (item.sectionId && !sectionIds.has(item.sectionId)) || !teacher || !course || !semester) {
      push('assignment', 'Assignment references a missing teacher, course, semester, or section.', item.id);
      return;
    }
    if (section && section.semesterId !== semester.id) push('assignment', `${course.code} is assigned to a section that does not belong to semester ${semester.number}.`, item.id);
    const visiting = teacher.departmentId !== semester.departmentId;
    const borrowedCourse = course.departmentId !== semester.departmentId;
    if (item.role === 'primary' && (visiting || borrowedCourse || course.semesterNumber !== semester.number)) push('assignment', `${course.code} with ${teacher.name}: primary assignments require a home teacher and home course at the same semester level.`, item.id);
    if (item.role === 'secondary' && !visiting && !borrowedCourse) push('assignment', `${course.code} with ${teacher.name}: secondary assignments must borrow a teacher, course, or both.`, item.id);
    if (item.role === 'secondary' && visiting && teacher.schedulingType !== 'secondary-capable') push('assignment', `${teacher.name} must be secondary-capable to teach ${course.code} for ${departmentLabel(semester.departmentId)}.`, item.id);
  });

  if (!workspace.rooms.length) push('room', 'Add at least one room or lab.');
  workspace.rooms.forEach((item) => {
    if (!departmentIds.has(item.departmentId) || !item.code.trim() || !item.name.trim() || item.capacity < 1 || item.borrowableByDepartmentIds?.some((id) => !departmentIds.has(id) || id === item.departmentId)) {
      push('room', `${item.code || 'A room'} needs valid ownership, sharing permissions, code, name, type, and positive capacity.`, item.id);
    }
  });

  const settings = workspace.daySettings;
  const start = toMinutes(settings.dayStart);
  const end = toMinutes(settings.dayEnd);
  const breakStart = toMinutes(settings.breakStart);
  const breakEnd = breakStart + settings.breakDurationMinutes;
  if (!validClock(settings.dayStart) || !validClock(settings.dayEnd) || !validClock(settings.breakStart) || settings.breakDurationMinutes < 30 || settings.breakDurationMinutes > 180 || settings.breakDurationMinutes % 30 !== 0 || start >= breakStart || breakEnd >= end) {
    push('settings', 'Day settings need 30-minute boundaries and a break strictly inside the teaching day.');
  }
  workspace.teachers.forEach((teacher) => { if (teacher.preferredStart && (toMinutes(teacher.preferredStart) < start || toMinutes(teacher.preferredEnd) > end)) push('teacher', `${teacher.name}'s preferred window must stay inside the teaching day.`, teacher.id); });
  return issues;
}

export function validateSessions(workspace: Workspace, sessions: Session[], selectedDepartmentIds?: string[]): Diagnostic[] {
  const issues: Diagnostic[] = [];
  const sectionMap = new Map(workspace.sections.map((item) => [item.id, item]));
  const semesterMap = new Map(workspace.semesters.map((item) => [item.id, item]));
  const courseMap = new Map(workspace.courses.map((item) => [item.id, item]));
  const teacherMap = new Map(workspace.teachers.map((item) => [item.id, item]));
  const roomMap = new Map(workspace.rooms.map((item) => [item.id, item]));
  const selected = selectedDepartmentIds ? new Set(selectedDepartmentIds) : null;

  // Completeness by identity (SRS FR-GEN-04): the multiset of required (assignment, section, occurrence)
  // tuples must equal the delivered one, and each delivered session must carry its assignment's teacher,
  // course and duration. Multi-section sessions deliver one occurrence to each of their sections.
  const required = new Map<string, { count: number; teacherId: string; courseId: string; durationMinutes: number; sectionId: string }>();
  requiredSessions(workspace, selectedDepartmentIds).forEach((item) => {
    const entry = required.get(item.key);
    if (entry) entry.count += 1;
    else required.set(item.key, { count: 1, teacherId: item.teacherId, courseId: item.courseId, durationMinutes: item.durationMinutes, sectionId: item.sectionId });
  });
  const delivered = new Map<string, number>();
  const expected = [...required.values()].reduce((sum, entry) => sum + entry.count, 0);
  if (sessions.length !== expected) issues.push({ kind: 'schedule', cause: 'data', message: `Expected ${expected} sessions but found ${sessions.length}.` });
  const describe = (courseId: string, sectionId: string) => { const course = courseMap.get(courseId); const section = sectionMap.get(sectionId); return `${course?.code || 'A course'} for section ${section?.code || sectionId}`; };
  sessions.forEach((session) => {
    session.sectionIds.forEach((sectionId) => {
      const key = sessionIdentity(session.assignmentId, sectionId);
      const entry = required.get(key);
      if (!entry) { issues.push({ kind: 'schedule', recordId: session.id, cause: 'data', message: `${describe(session.courseId, sectionId)} does not belong to any scheduled assignment in this scope.` }); return; }
      delivered.set(key, (delivered.get(key) || 0) + 1);
      if (sectionMap.get(sectionId)?.semesterId !== session.semesterId || entry.teacherId !== session.teacherId || entry.courseId !== session.courseId || entry.durationMinutes !== session.durationMinutes) {
        issues.push({ kind: 'schedule', recordId: session.id, cause: 'data', message: `${describe(entry.courseId, sectionId)} no longer matches its assignment (semester, teacher, course, or duration changed).` });
      }
    });
  });
  required.forEach((entry, key) => {
    const count = delivered.get(key) || 0;
    if (count < entry.count) issues.push({ kind: 'schedule', cause: 'data', message: `${describe(entry.courseId, entry.sectionId)} is missing ${entry.count - count} of its ${plural(entry.count, 'weekly session')}.` });
    if (count > entry.count) issues.push({ kind: 'schedule', cause: 'data', message: `${describe(entry.courseId, entry.sectionId)} has ${plural(count - entry.count, 'extra session')}.` });
  });

  const settings = workspace.daySettings;
  const dayStart = toMinutes(settings.dayStart);
  const dayEnd = toMinutes(settings.dayEnd);
  const breakStart = toMinutes(settings.breakStart);
  const breakEnd = breakStart + settings.breakDurationMinutes;
  sessions.forEach((session) => {
    const course = courseMap.get(session.courseId);
    const teacher = teacherMap.get(session.teacherId);
    const room = roomMap.get(session.roomId);
    const semester = semesterMap.get(session.semesterId);
    const sections = session.sectionIds.map((id) => sectionMap.get(id)).filter(Boolean);
    if (!course || !teacher || !room || !semester || !sections.length) { issues.push({ kind: 'schedule', recordId: session.id, cause: 'data', message: 'Session references a missing resource.' }); return; }
    if (selected && !selected.has(semester.departmentId)) issues.push({ kind: 'schedule', recordId: session.id, cause: 'data', message: `${course.code} belongs to a department outside this generated draft.` });
    const finish = session.startMinutes + session.durationMinutes;
    if (!semester.activeWeekdays.includes(session.day)) issues.push({ kind: 'schedule', recordId: session.id, cause: 'data', message: `${course.code} is outside its semester's active weekdays.` });
    if (session.startMinutes < dayStart || finish > dayEnd || (session.startMinutes < breakEnd && finish > breakStart) || session.startMinutes % 30 || session.durationMinutes % 30) issues.push({ kind: 'schedule', recordId: session.id, cause: 'data', message: `${course.code} is outside the valid teaching blocks.` });
    const requiredCapacity = sections.reduce((sum, section) => sum + (section?.studentCount || 0), 0);
    if (room.type !== course.type || room.capacity < requiredCapacity || !canDepartmentUseRoom(room, semester.departmentId)) issues.push({ kind: 'schedule', recordId: session.id, cause: 'data', message: `${course.code} uses an incompatible, undersized, or unauthorized room (${room.code}).` });
    if (teacher.departmentId !== semester.departmentId && teacher.schedulingType !== 'secondary-capable') issues.push({ kind: 'schedule', recordId: session.id, cause: 'data', message: `${teacher.name} is not permitted as a visiting teacher.` });
  });
  for (let i = 0; i < sessions.length; i += 1) {
    for (let j = i + 1; j < sessions.length; j += 1) {
      const a = sessions[i]!;
      const b = sessions[j]!;
      if (!overlap(a, b)) continue;
      if (a.teacherId === b.teacherId) issues.push({ kind: 'schedule', recordId: b.id, cause: 'data', message: `Teacher collision detected (${teacherMap.get(a.teacherId)?.name || a.teacherId}).` });
      if (a.roomId === b.roomId) issues.push({ kind: 'schedule', recordId: b.id, cause: 'data', message: `Room collision detected (${roomMap.get(a.roomId)?.code || a.roomId}).` });
      if (a.sectionIds.some((id) => b.sectionIds.includes(id))) issues.push({ kind: 'schedule', recordId: b.id, cause: 'data', message: `Section collision detected (${courseMap.get(a.courseId)?.code || a.courseId} and ${courseMap.get(b.courseId)?.code || b.courseId}).` });
    }
  }
  workspace.teachers.forEach((teacher) => {
    for (let day = 1; day <= 7; day += 1) {
      const minutes = sessions.filter((item) => item.teacherId === teacher.id && item.day === day).reduce((sum, item) => sum + item.durationMinutes, 0);
      if (minutes > teacher.maxDailyHours * 60) issues.push({ kind: 'schedule', cause: 'data', message: `${teacher.name} exceeds the daily teaching limit.` });
    }
  });
  const seen = new Set<string>();
  sessions.forEach((session) => {
    session.sectionIds.forEach((sectionId) => {
      const key = `${session.courseId}:${sectionId}:${session.day}`;
      if (seen.has(key)) issues.push({ kind: 'schedule', recordId: session.id, cause: 'data', message: `${courseMap.get(session.courseId)?.code || 'A course'} repeats for the same section on one day.` });
      seen.add(key);
    });
  });
  return issues;
}

const RESOURCE_KEYS = ['departments', 'semesters', 'sections', 'courses', 'teachers', 'assignments', 'rooms'] as const;
const MAX_FINGERPRINTS = 5000;

/** Structural checks shared by strict import and lenient restore; throws with a user-facing message. */
function normalizeWorkspace(value: unknown): Workspace {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('The selected file does not contain a workspace object.');
  const workspace = value as Workspace;
  if (workspace.schemaVersion !== 1) throw new Error('This workspace schema version is not supported.');
  if (RESOURCE_KEYS.some((key) => !Array.isArray(workspace[key]))) throw new Error('The workspace is missing one or more resource lists.');
  const limits = DLP_POLICY.MAX_RECORDS;
  const oversized = RESOURCE_KEYS.find((key) => workspace[key].length > limits[key]);
  if (oversized) throw new Error(`The workspace exceeds the ${limits[oversized]} record limit for ${oversized}.`);
  if (workspace.generationSignatures !== undefined && (!Array.isArray(workspace.generationSignatures) || workspace.generationSignatures.length > MAX_FINGERPRINTS || workspace.generationSignatures.some((item) => typeof item !== 'string' || item.length > 80))) throw new Error('The workspace contains invalid generation history.');
  return { ...workspace, generation: workspace.generation || null, generationSignatures: workspace.generationSignatures || [], updatedAt: workspace.updatedAt || new Date().toISOString() };
}

/** Strict: an imported workspace whose timetable is invalid is rejected (SRS FR-WS-04). */
export function sanitizeWorkspace(value: unknown): Workspace {
  const normalized = normalizeWorkspace(value);
  if (normalized.generation) {
    const resultIssues = validateSessions(normalized, normalized.generation.sessions, normalized.generation.departmentIds);
    if (resultIssues.length) throw new Error(`Imported timetable is invalid: ${resultIssues[0]!.message}`);
  }
  return normalized;
}

export const STALE_DRAFT_NOTICE = 'The saved timetable no longer matched the saved data and was removed. Your resources are intact; generate again when ready.';

/**
 * Lenient: used when loading from device storage (SRS FR-WS-03, decision D-05). Structural failures still
 * throw so the caller can quarantine the copy, but a stale draft is discarded with a notice instead of
 * making the whole workspace unreadable.
 */
export function restoreWorkspace(value: unknown): { workspace: Workspace; notices: string[] } {
  const normalized = normalizeWorkspace(value);
  if (!normalized.generation) return { workspace: normalized, notices: [] };
  const sessions = Array.isArray(normalized.generation.sessions) ? normalized.generation.sessions : null;
  const issues = sessions ? validateSessions(normalized, sessions, normalized.generation.departmentIds) : [{ message: 'Session list missing.' }];
  if (!issues.length) return { workspace: normalized, notices: [] };
  return { workspace: { ...normalized, generation: null }, notices: [STALE_DRAFT_NOTICE] };
}
