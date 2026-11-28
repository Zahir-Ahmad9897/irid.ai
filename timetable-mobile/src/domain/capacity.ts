import { isSemesterScheduled, scheduledAssignments, sectionsForAssignment } from './scope';
import { Assignment, Course, Room, Workspace, canDepartmentUseRoom, toMinutes } from './types';

/**
 * Capacity estimate (SRS FR-GEN-03, SDD §3.4).
 *
 * Three kinds of rows are produced for the selected scope:
 *  - `department` rows compare one department's weekly demand for a room type with the hours its own
 *    rooms and the rooms it may borrow can offer on the weekdays its active semesters actually use;
 *  - `pool` rows (only when two or more selected departments share rooms of a type) compare the demand
 *    that overflows home rooms with the combined supply of the shared rooms, so an over-subscribed pool
 *    is visible even though every department row looks fine on its own;
 *  - `teacher` rows list teachers whose assigned weekly hours exceed their daily limit times the
 *    weekdays available to them.
 * Every row is an estimate: a shortage blocks generation, a pass does not promise a solution.
 */
export interface CapacityRow {
  scope: 'department' | 'pool' | 'teacher';
  departmentId: string;
  departmentName: string;
  type: 'lecture' | 'lab' | 'teacher';
  required: number;
  home: number;
  borrowable: number;
  total: number;
  shortage: number;
  /** Number of teaching days the supply figures assume. */
  days: number;
  estimate: true;
}

const ROOM_TYPES = ['lecture', 'lab'] as const;
const round = (value: number) => Math.round(value * 100) / 100;

function hoursPerRoomDay(workspace: Workspace, packingMinutes: number): number {
  const { dayStart, dayEnd, breakStart, breakDurationMinutes } = workspace.daySettings;
  const morning = Math.max(0, toMinutes(breakStart) - toMinutes(dayStart));
  const afternoon = Math.max(0, toMinutes(dayEnd) - toMinutes(breakStart) - breakDurationMinutes);
  const packing = Math.max(30, packingMinutes);
  return (Math.floor(morning / packing) * packing + Math.floor(afternoon / packing) * packing) / 60;
}

function weeklyHours(workspace: Workspace, assignments: Assignment[], courses: Map<string, Course>): number {
  return assignments.reduce((sum, assignment) => {
    const course = courses.get(assignment.courseId);
    if (!course) return sum;
    return sum + course.sessionHours * course.sessionsPerWeek * sectionsForAssignment(workspace, assignment).length;
  }, 0);
}

function activeDays(workspace: Workspace, semesterIds: Set<string>): number {
  const days = new Set<number>();
  workspace.semesters.forEach((semester) => { if (semesterIds.has(semester.id) && isSemesterScheduled(semester)) semester.activeWeekdays.forEach((day) => days.add(day)); });
  return days.size;
}

export function calculateCapacity(workspace: Workspace, selectedDepartmentIds?: string[]): CapacityRow[] {
  const courses = new Map(workspace.courses.map((course) => [course.id, course]));
  const departments = workspace.departments.filter((department) => !selectedDepartmentIds || selectedDepartmentIds.includes(department.id));
  const semestersByDepartment = new Map(departments.map((department) => [department.id, new Set(workspace.semesters.filter((semester) => semester.departmentId === department.id).map((semester) => semester.id))]));
  const inScope = scheduledAssignments(workspace, departments.map((department) => department.id));
  const rows: CapacityRow[] = [];
  const poolInputs = new Map<'lecture' | 'lab', { overflow: number; departments: Set<string>; packing: number }>();

  departments.forEach((department) => {
    const semesterIds = semestersByDepartment.get(department.id)!;
    ROOM_TYPES.forEach((type) => {
      const assignments = inScope.filter((assignment) => semesterIds.has(assignment.semesterId) && courses.get(assignment.courseId)?.type === type);
      if (!assignments.length) return;
      const required = weeklyHours(workspace, assignments, courses);
      const packing = Math.min(...assignments.map((assignment) => courses.get(assignment.courseId)!.sessionHours * 60));
      const days = activeDays(workspace, new Set(assignments.map((assignment) => assignment.semesterId)));
      const perRoom = hoursPerRoomDay(workspace, packing) * days;
      const compatible = workspace.rooms.filter((room) => room.type === type && canDepartmentUseRoom(room, department.id));
      const home = compatible.filter((room) => room.departmentId === department.id).length * perRoom;
      const borrowable = compatible.filter((room) => room.departmentId !== department.id).length * perRoom;
      const total = home + borrowable;
      rows.push({ scope: 'department', departmentId: department.id, departmentName: department.name, type, required: round(required), home: round(home), borrowable: round(borrowable), total: round(total), shortage: round(Math.max(0, required - total)), days, estimate: true });
      if (borrowable > 0) {
        const pool = poolInputs.get(type) || { overflow: 0, departments: new Set<string>(), packing };
        pool.overflow += Math.max(0, required - home);
        pool.departments.add(department.id);
        pool.packing = Math.min(pool.packing, packing);
        poolInputs.set(type, pool);
      }
    });
  });

  // Shared-pool rows: the overflow of every selected department that can borrow a room of this type
  // against the combined supply of the rooms they may borrow, counted once (decision D-03).
  poolInputs.forEach((pool, type) => {
    if (pool.departments.size < 2) return;
    const sharedRooms = workspace.rooms.filter((room: Room) => room.type === type && [...pool.departments].some((departmentId) => room.departmentId !== departmentId && canDepartmentUseRoom(room, departmentId)));
    const supply = sharedRooms.reduce((sum, room) => {
      const users = [...pool.departments].filter((departmentId) => room.departmentId !== departmentId && canDepartmentUseRoom(room, departmentId));
      const semesterIds = new Set(users.flatMap((departmentId) => [...(semestersByDepartment.get(departmentId) || [])]));
      return sum + hoursPerRoomDay(workspace, pool.packing) * activeDays(workspace, semesterIds);
    }, 0);
    rows.push({ scope: 'pool', departmentId: `pool:${type}`, departmentName: type === 'lab' ? 'Shared labs' : 'Shared lecture rooms', type, required: round(pool.overflow), home: 0, borrowable: round(supply), total: round(supply), shortage: round(Math.max(0, pool.overflow - supply)), days: 0, estimate: true });
  });

  // Teacher rows: only teachers whose weekly load cannot fit their daily limit on their available weekdays.
  const teacherAssignments = new Map<string, Assignment[]>();
  inScope.forEach((assignment) => teacherAssignments.set(assignment.teacherId, [...(teacherAssignments.get(assignment.teacherId) || []), assignment]));
  teacherAssignments.forEach((assignments, teacherId) => {
    const teacher = workspace.teachers.find((item) => item.id === teacherId);
    if (!teacher) return;
    const required = weeklyHours(workspace, assignments, courses);
    const days = activeDays(workspace, new Set(assignments.map((assignment) => assignment.semesterId)));
    const available = teacher.maxDailyHours * days;
    if (required <= available) return;
    rows.push({ scope: 'teacher', departmentId: teacher.departmentId, departmentName: teacher.name, type: 'teacher', required: round(required), home: round(available), borrowable: 0, total: round(available), shortage: round(required - available), days, estimate: true });
  });

  return rows;
}
