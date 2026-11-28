import { Assignment, Course, Section, Semester, Workspace } from './types';

/**
 * Scope resolution — the single place that decides which assignments are
 * scheduled (SDD §3.2). The generator, the validator, the capacity estimate
 * and the Generate screen all derive their expectations from here, so a
 * semester that is inactive (SRS FR-RES-08) or outside the selected
 * departments is treated identically everywhere.
 */

/** A semester is scheduled unless it is explicitly marked inactive. */
export const isSemesterScheduled = (semester: Semester): boolean => semester.active !== false;

/** Assignments whose semester is active and, when a selection is given, inside the selected departments. */
export function scheduledAssignments(workspace: Workspace, departmentIds?: string[]): Assignment[] {
  const selected = departmentIds ? new Set(departmentIds) : null;
  const semesters = new Map(workspace.semesters.map((semester) => [semester.id, semester]));
  return workspace.assignments.filter((assignment) => {
    const semester = semesters.get(assignment.semesterId);
    if (!semester || !isSemesterScheduled(semester)) return false;
    return !selected || selected.has(semester.departmentId);
  });
}

/** The sections an assignment teaches: one named section, or every section of its semester. */
export function sectionsForAssignment(workspace: Workspace, assignment: Assignment): Section[] {
  if (assignment.sectionId) return workspace.sections.filter((section) => section.id === assignment.sectionId);
  return workspace.sections.filter((section) => section.semesterId === assignment.semesterId);
}

/** One weekly meeting the timetable must contain (SRS FR-GEN-04). */
export interface RequiredSession {
  key: string;
  assignmentId: string;
  sectionId: string;
  occurrence: number;
  teacherId: string;
  courseId: string;
  semesterId: string;
  durationMinutes: number;
}

/** Identity key shared by required and delivered sessions: assignment × section. */
export const sessionIdentity = (assignmentId: string, sectionId: string) => `${assignmentId}|${sectionId}`;

/** Every required (assignment, section, occurrence) tuple for the scope, with the course and teacher it must carry. */
export function requiredSessions(workspace: Workspace, departmentIds?: string[]): RequiredSession[] {
  const courses = new Map(workspace.courses.map((course) => [course.id, course]));
  return scheduledAssignments(workspace, departmentIds).flatMap((assignment) => {
    const course: Course | undefined = courses.get(assignment.courseId);
    if (!course) return [];
    return sectionsForAssignment(workspace, assignment).flatMap((section) =>
      Array.from({ length: course.sessionsPerWeek }, (_, occurrence) => ({
        key: sessionIdentity(assignment.id, section.id),
        assignmentId: assignment.id,
        sectionId: section.id,
        occurrence,
        teacherId: assignment.teacherId,
        courseId: course.id,
        semesterId: assignment.semesterId,
        durationMinutes: course.sessionHours * 60,
      })),
    );
  });
}

/** Number of sessions a complete draft for the scope must contain. */
export const expectedSessionCount = (workspace: Workspace, departmentIds?: string[]) => requiredSessions(workspace, departmentIds).length;

/** Non-blocking readiness notes shown beside the capacity estimate (SRS FR-RES-02, FR-RES-08). */
export function readinessNotes(workspace: Workspace, departmentIds?: string[]): string[] {
  const selected = departmentIds ? new Set(departmentIds) : null;
  const inScope = workspace.semesters.filter((semester) => !selected || selected.has(semester.departmentId));
  const inactive = inScope.filter((semester) => !isSemesterScheduled(semester));
  const departments = new Map(workspace.departments.map((department) => [department.id, department]));
  const notes: string[] = [];
  if (inactive.length) notes.push(`${inactive.length} semester${inactive.length === 1 ? ' is' : 's are'} inactive and ${inactive.length === 1 ? 'is' : 'are'} not scheduled.`);
  const idle = inScope.filter((semester) => isSemesterScheduled(semester)
    && !workspace.assignments.some((assignment) => assignment.semesterId === semester.id)
    && workspace.sections.some((section) => section.semesterId === semester.id));
  idle.forEach((semester) => {
    const department = departments.get(semester.departmentId);
    notes.push(`Semester ${semester.number} of ${department?.code || department?.name || 'a department'} has sections but no course assignments, so it will produce no sessions.`);
  });
  return notes;
}
