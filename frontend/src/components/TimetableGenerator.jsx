import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Wand2, CheckCircle2, Download, Pencil, Save, X, Check, Trash2, Info, Square } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import StatusBanner from './StatusBanner.jsx';
import StepWizard from './StepWizard.jsx';
import { useStickyState } from '../hooks/useStickyState.js';
import { managementApi } from '../management-api.js';
import { calculateWeeklyCapacity } from '../timetable-capacity.js';

const POLL_MS = 2000;
// Transient polling failures (network blip, 5xx) are retried; only a persistent
// outage or an explicit 404 (job expired / service restarted) stops polling.
const MAX_POLL_FAILURES = 5;
const SEARCH_MINUTE_OPTIONS = Array.from({ length: 12 }, (_, index) => (index + 1) * 5);
// FR-TIMETABLE-QUALITY-001: what the semester improvement pass changed, from
// the counts the service measured before and after it. Empty when nothing improved.
function qualityNote(quality) {
  if (!quality?.semesters_improved) return '';
  const before = quality.before || {};
  const after = quality.after || {};
  const parts = [];
  if (after.preferences_total) parts.push(`teacher time preferences met ${after.preferences_met} of ${after.preferences_total} (was ${before.preferences_met})`);
  if (before.short_days !== after.short_days) parts.push(`days with fewer classes than preferred ${after.short_days} (was ${before.short_days})`);
  return ` Quality pass improved ${quality.semesters_improved} semester(s)${parts.length ? `: ${parts.join('; ')}` : ''}.`;
}
// The server keeps the latest generated timetable per data source until it is
// deleted; this browser copy tracks a running job and covers server outages.
const GENERATION_STORAGE_KEY_PREFIX = 'irid.timetable-generation.v5';
// v4 stored the system and manual timetables under one key per user.
const LEGACY_GENERATION_STORAGE_KEY_PREFIX = 'irid.timetable-generation.v4';
const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const displayDays = (rows) => DAY_NAMES.slice(0, rows.reduce((count, row) => Math.max(count, row.dayIndex + 1), 5));
const SUBJECT_COLORS = [
  { background: '#DBEAFE', border: '#93C5FD', excel: 'FFDBEAFE' },
  { background: '#DCFCE7', border: '#86EFAC', excel: 'FFDCFCE7' },
  { background: '#FEF3C7', border: '#FCD34D', excel: 'FFFEF3C7' },
  { background: '#FCE7F3', border: '#F9A8D4', excel: 'FFFCE7F3' },
  { background: '#EDE9FE', border: '#C4B5FD', excel: 'FFEDE9FE' },
  { background: '#CFFAFE', border: '#67E8F9', excel: 'FFCFFAFE' },
  { background: '#E0F2FE', border: '#7DD3FC', excel: 'FFE0F2FE' },
  { background: '#E2E8F0', border: '#94A3B8', excel: 'FFE2E8F0' },
];

const subjectColor = (course = '') => {
  const hash = [...course].reduce((value, character) => ((value * 31) + character.charCodeAt(0)) >>> 0, 0);
  return SUBJECT_COLORS[hash % SUBJECT_COLORS.length];
};

const departmentReference = (department = {}, fallback = '') => {
  const name = String(department.name || '').trim();
  const code = String(department.code || '').trim();
  if (name && code && name.toLowerCase() !== code.toLowerCase()) return `${name} (${code})`;
  return name || code || fallback;
};

const borrowingLabels = (item) => [
  item.borrowedCourse && item.courseDepartment ? `Course borrowed from ${item.courseDepartment}` : '',
  item.crossDepartmentTeacher && item.teacherDepartment ? `Teacher borrowed from ${item.teacherDepartment}` : '',
  item.borrowedRoom && item.roomDepartment ? `${item.roomType === 'lab' ? 'Lab' : 'Room'} borrowed from ${item.roomDepartment}` : '',
].filter(Boolean);

const saveGeneration = (key, value) => {
  try { window.localStorage.setItem(key, JSON.stringify(value)); return; } catch { /* Quota or disabled storage. */ }
  // A whole-institution draft can exceed the browser quota once the previous
  // timetable is kept as a fallback; keep the newest timetable instead.
  try { window.localStorage.setItem(key, JSON.stringify({ ...value, previous: undefined })); } catch { /* Storage can be disabled. */ }
};
const readGeneration = (key) => {
  try { return JSON.parse(window.localStorage.getItem(key) || 'null'); } catch { return null; }
};
const clearGeneration = (key) => {
  try { window.localStorage.removeItem(key); } catch { /* Storage can be disabled. */ }
};
const createGenerationSeed = (previousSeed) => {
  let seed;
  do {
    seed = window.crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff;
  } while (seed === previousSeed);
  return seed;
};

const catalogSignature = (catalog) => JSON.stringify({
  courses: (catalog.courses || []).map(({ id, sourceCourseId, departmentId, ownerDepartmentId, academicLevel, creditHours, deliveryType, sessionHours, sessionsPerWeek, sectionIds }) => ({ id, sourceCourseId, departmentId, ownerDepartmentId, academicLevel, creditHours, deliveryType, sessionHours, sessionsPerWeek, sectionIds })),
  teachers: (catalog.teachers || []).map(({ id, departmentId, schedulingType, approvedCourseIds, preferredStart, preferredEnd, preferencePriority }) => ({ id, departmentId, schedulingType, preferredStart: preferredStart || '', preferredEnd: preferredEnd || '', preferencePriority: preferencePriority || 'low', approvedCourseIds: [...(approvedCourseIds || [])].sort() })),
  assignments: (catalog.courseSectionAssignments || []).map(({ courseId, sectionId, teacherId }) => ({ courseId, sectionId, teacherId })),
  teacherCourseAssignments: (catalog.teacherCourseAssignments || []).map(({ teacherId, courseId, semesterId, role }) => ({ teacherId, courseId, semesterId, role })),
  semesters: (catalog.semesters || []).map(({ id, isActive, activeDays, activeWeekdays }) => ({ id, isActive, activeDays, activeWeekdays })),
  rooms: (catalog.rooms || []).map(({ id, departmentId, roomType, capacity, borrowable, allowedDepartmentIds }) => ({ id, departmentId, roomType, capacity, borrowable, allowedDepartmentIds })),
  daySettings: catalog.daySettings || {},
});

const timeAtTick = (start, tick) => {
  const [hour, minute] = start.split(':').map(Number);
  const total = hour * 60 + minute + tick * 30;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};

const gridSlots = (startMinutes, endMinutes) => Array.from({ length: (endMinutes - startMinutes) / 30 }, (_, index) => startMinutes + index * 30);
const minutesFromTime = (value) => {
  const [hour, minute] = value.split(':').map(Number);
  return hour * 60 + minute;
};
const displayTime = (minutes) => {
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  const suffix = hour >= 12 ? 'PM' : 'AM';
  const displayHour = hour % 12 || 12;
  return `${String(displayHour).padStart(2, '0')}:${String(minute).padStart(2, '0')} ${suffix}`;
};
const timetableGroups = (rows) => {
  const groups = new Map();
  rows.forEach((row) => {
    const key = `${row.department}\u0000${row.semester}\u0000${row.section}`;
    if (!groups.has(key)) groups.set(key, { department: row.department, semester: row.semester, section: row.section, rows: [] });
    groups.get(key).rows.push(row);
  });
  return [...groups.values()];
};

function WeeklyTimetableGrid({ rows }) {
  return <div className="space-y-lg">
    {timetableGroups(rows).map((group) => { const first = group.rows[0] || {}; const gridStartMinutes = minutesFromTime(first.scheduleStart || '08:00'); const gridEndMinutes = minutesFromTime(first.scheduleEnd || '17:00'); const breakStartMinutes = minutesFromTime(first.breakStart || '13:00'); const breakEndMinutes = minutesFromTime(first.breakEnd || '14:00'); const slots = gridSlots(gridStartMinutes, gridEndMinutes); return <section key={`${group.department}:${group.semester}:${group.section}`} className="overflow-hidden rounded-md border border-slate-400 bg-white text-slate-950">
      <div className="text-center font-serif">
        {first.institution ? <p className="bg-primary px-md py-xs text-xs font-bold uppercase tracking-wide text-on-primary">{first.institution}</p> : null}
        <p className="bg-secondary px-md py-xs text-xs font-bold uppercase text-on-primary">Department of {group.department}</p>
        <p className="border-b border-slate-500 px-md py-xs font-bold uppercase">Time Table - {group.semester} - Section {group.section}</p>
      </div>
      <div className="max-w-full overflow-x-auto overscroll-x-contain" role="region" aria-label={`${group.department} ${group.semester} section ${group.section} weekly timetable. Scroll horizontally to see later times.`} tabIndex={0}>
        <table className="w-full min-w-[1500px] table-fixed border-collapse text-center text-xs">
          <thead><tr className="bg-zinc-700 text-white"><th className="w-24 border border-slate-500 p-xs">Semester</th><th className="w-24 border border-slate-500 p-xs">Day</th>{slots.map((slot) => <th key={slot} className="border border-slate-500 p-xs font-semibold">{displayTime(slot)}-<br />{displayTime(slot + 30)}</th>)}</tr></thead>
          <tbody>{displayDays(group.rows).map((day, dayIndex) => {
            const dayRows = group.rows.filter((row) => row.dayIndex === dayIndex);
            const cells = [];
            for (let slotIndex = 0; slotIndex < slots.length;) {
              const slot = slots[slotIndex];
              if (slot === breakStartMinutes) {
                cells.push(<td key="break" colSpan={(breakEndMinutes - breakStartMinutes) / 30} className="border border-slate-500 bg-white font-bold tracking-wider">BREAK</td>);
                slotIndex += (breakEndMinutes - breakStartMinutes) / 30;
                continue;
              }
              const session = dayRows.find((row) => minutesFromTime(row.start) === slot);
              if (!session) {
                cells.push(<td key={slot} className="h-20 border border-slate-500 bg-white" />);
                slotIndex += 1;
                continue;
              }
              const span = Math.max(1, (minutesFromTime(session.end) - minutesFromTime(session.start)) / 30);
              const color = session.borrowed ? { background: '#FECACA', border: '#EF4444' } : subjectColor(session.course);
              cells.push(<td key={session.sourceIndex} colSpan={span} className="h-20 border p-xs font-serif" style={{ backgroundColor: color.background, borderColor: color.border }}><strong>{session.course}</strong>{session.borrowedCourse && session.courseDepartment ? <><br/><span className="font-sans text-[10px] font-bold text-red-900">Course borrowed from {session.courseDepartment}</span></>:null}<br />{session.teacher}{session.crossDepartmentTeacher && session.teacherDepartment ? <><br /><span className="font-sans text-[10px] font-bold text-red-900">Teacher borrowed from {session.teacherDepartment}</span></> : null}<br /><span className="font-semibold">{session.room}</span>{session.borrowedRoom && session.roomDepartment ? <><br /><span className="font-sans text-[10px] font-bold text-red-900">{session.roomType === 'lab' ? 'Lab' : 'Room'} borrowed from {session.roomDepartment}</span></> : null}</td>);
              slotIndex += span;
            }
            return <tr key={day}>{dayIndex === 0 && <th rowSpan={displayDays(group.rows).length} className="border border-slate-500 bg-slate-100 p-xs font-serif font-bold">{group.semester}<br /><span className="text-[10px]">Section {group.section}</span></th>}<th className="border border-slate-500 bg-slate-200 p-xs font-serif font-bold">{day}</th>{cells}</tr>;
          })}</tbody>
        </table>
      </div>
      <div className="max-w-full overflow-x-auto overscroll-x-contain" role="region" aria-label={`${group.department} ${group.semester} section ${group.section} course list`} tabIndex={0}>
        <table className="w-full min-w-[900px] border-collapse text-left text-[11px]">
          <thead><tr className="bg-zinc-700 text-white"><th className="border border-slate-500 p-xs">Subject Code</th><th className="border border-slate-500 p-xs">Subject Name</th><th className="border border-slate-500 p-xs text-center">Semester</th><th className="border border-slate-500 p-xs text-center">Contact Hours</th><th className="border border-slate-500 p-xs text-center">Credit Hours</th><th className="border border-slate-500 p-xs">Course Instructor</th><th className="border border-slate-500 p-xs">Room / Location</th></tr></thead>
          <tbody>{[...new Map(group.rows.map((row) => [row.course, row])).values()].map((row) => { const color = row.borrowed ? { background: '#FECACA' } : subjectColor(row.course); return <tr key={row.course} style={{ backgroundColor: color.background }}><td className="border border-slate-500 p-xs font-semibold">{row.courseCode || '-'}</td><td className="border border-slate-500 p-xs">{row.course}{row.borrowedCourse && row.courseDepartment ? <span className="block text-[9px] font-bold text-red-900">Course borrowed from {row.courseDepartment}</span> : null}</td><td className="border border-slate-500 p-xs text-center">{group.semester}</td><td className="border border-slate-500 p-xs text-center">{row.contactHours}</td><td className="border border-slate-500 p-xs text-center">{row.creditHours}</td><td className="border border-slate-500 p-xs">{row.teacher}{row.crossDepartmentTeacher && row.teacherDepartment ? <span className="block text-[9px] font-bold text-red-900">Teacher borrowed from {row.teacherDepartment}</span> : null}</td><td className="border border-slate-500 p-xs">{row.room}{row.borrowedRoom && row.roomDepartment ? <span className="block text-[9px] font-bold text-red-900">{row.roomType === 'lab' ? 'Lab' : 'Room'} borrowed from {row.roomDepartment}</span> : null}</td></tr>; })}</tbody>
        </table>
      </div>
    </section>; })}
  </div>;
}

export function timetableRows(result) {
  if (!result?.sessions?.length) return [];
  const { snapshot } = result;
  const courses = new Map(snapshot.courses.map((item) => [item.id, item]));
  const teachers = new Map(snapshot.teachers.map((item) => [item.id, item]));
  const rooms = new Map(snapshot.rooms.map((item) => [item.id, item]));
  const batches = new Map(snapshot.batches.map((item) => [item.id, item]));
  const departments = new Map(snapshot.departments.map((item) => [item.id, item]));
  const sections = new Map(snapshot.sections.map((item) => [item.id, item]));
  return result.sessions.map((session, sourceIndex) => {
    const course = courses.get(session.course) || {};
    const batch = batches.get(course.batch) || {};
    const department = departments.get(batch.dept) || {};
    const room = rooms.get(session.room) || {};
    const teacher = teachers.get(session.teacher) || {};
    const teacherDepartment = departments.get(teacher.home_dept) || {};
    const roomDepartment = departments.get(room.dept) || {};
    const courseDepartment = departments.get(course.owner_department) || {};
    const teacherDepartmentLabel = departmentReference(teacherDepartment, teacher.home_dept || '');
    const roomDepartmentLabel = departmentReference(roomDepartment, room.dept || '');
    const teacherName = teacher.name || session.teacher;
    const roomName = room.name || session.room;
    return {
      institution: String(result.institutionName || '').trim(),
      courseId: course.source_course_id || course.id || session.course,
      semesterId: batch.id || course.batch,
      departmentId: batch.dept || '',
      teacherId: session.teacher,
      teacherIds: course.co_teacher_ids || [session.teacher],
      roomId: session.room,
      sectionIds: session.sections || [],
      department: department.name || batch.dept || '', semester: batch.semester || '',
      section: (session.sections || []).map((id) => sections.get(id)?.name || 'A').join(', ') || 'A',
      dayIndex: session.day, day: DAY_NAMES[session.day] || `Day ${session.day + 1}`,
      start: timeAtTick(snapshot.config.day_start_time, session.start_tick),
      end: timeAtTick(snapshot.config.day_start_time, session.start_tick + session.length),
      scheduleStart: snapshot.config.day_start_time,
      scheduleEnd: snapshot.config.day_end_time,
      breakStart: snapshot.config.break_start_time,
      breakEnd: snapshot.config.break_end_time,
      course: course.name || session.course, courseCode: course.code || '',
      courseDepartment: departmentReference(courseDepartment, course.owner_department || ''), borrowedCourse: Boolean(course.owner_department && course.owner_department !== batch.dept),
      creditHours: course.credit_hours || '', contactHours: Number(course.session_hours || 0) * Number(course.sessions_per_week || 0) || course.credit_hours || '',
      teacher: teacherName, teacherDepartment: teacherDepartmentLabel,
      room: roomName,
      roomDepartment: roomDepartmentLabel, roomType: room.type || '',
      borrowedRoom: Boolean(session.borrowed), crossDepartmentTeacher: Boolean(session.cross_dept_teacher),
      borrowed: Boolean(session.borrowed || session.cross_dept_teacher || (course.owner_department && course.owner_department !== batch.dept)), sourceIndex,
    };
  }).sort((a, b) => a.department.localeCompare(b.department) || a.semester.localeCompare(b.semester)
    || a.section.localeCompare(b.section) || a.dayIndex - b.dayIndex
    || a.start.localeCompare(b.start) || a.course.localeCompare(b.course));
}

// Student copy: same sessions, without the cross-department borrowing details
// (red text and light-red highlight) that only administrators need.
export function studentTimetableRows(rows) {
  return rows.map((row) => ({ ...row, borrowed: false, borrowedCourse: false, crossDepartmentTeacher: false, borrowedRoom: false }));
}

async function exportTimetable(rows, audience = 'admin') {
  const ExcelJS = await import('exceljs/dist/exceljs.min.js');
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'SSMS';
  workbook.created = new Date();
  const sheet = workbook.addWorksheet('Weekly timetable', { views: [{ state: 'frozen', xSplit: 1 }] });
  sheet.properties.defaultRowHeight = 22;
  sheet.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 };
  sheet.getColumn(1).width = 14;
  sheet.getColumn(2).width = 14;
  const gridStartMinutes = minutesFromTime(rows[0]?.scheduleStart || '08:00');
  const gridEndMinutes = minutesFromTime(rows[0]?.scheduleEnd || '17:00');
  const breakStartMinutes = minutesFromTime(rows[0]?.breakStart || '13:00');
  const breakEndMinutes = minutesFromTime(rows[0]?.breakEnd || '14:00');
  const slots = gridSlots(gridStartMinutes, gridEndMinutes);
  slots.forEach((_, index) => { sheet.getColumn(index + 3).width = 13; });
  let cursor = 1;
  timetableGroups(rows).forEach((group) => {
    const lastColumn = slots.length + 2;
    const institutionName = String(group.rows[0]?.institution || '').trim();
    if (institutionName) {
      sheet.mergeCells(cursor, 1, cursor, lastColumn);
      const institution = sheet.getCell(cursor, 1);
      institution.value = institutionName.toUpperCase();
      institution.font = { name: 'Times New Roman', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
      institution.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF003B70' } };
      institution.alignment = { horizontal: 'center', vertical: 'middle' };
      sheet.getRow(cursor).height = 24;
      cursor += 1;
    }
    sheet.mergeCells(cursor, 1, cursor, lastColumn);
    const title = sheet.getCell(cursor, 1);
    title.value = `DEPARTMENT OF ${group.department.toUpperCase()} | TIME TABLE - ${group.semester.toUpperCase()} - SECTION ${group.section}`;
    title.font = { name: 'Times New Roman', size: 12, bold: true, color: { argb: 'FFFFFFFF' } };
    title.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD71920' } };
    title.alignment = { horizontal: 'center', vertical: 'middle' };
    cursor += 1;
    const headerValues = ['Semester', 'Day', ...slots.map((slot) => `${displayTime(slot)} - ${displayTime(slot + 30)}`)];
    const gridHeader = sheet.getRow(cursor);
    gridHeader.values = headerValues;
    gridHeader.height = 32;
    gridHeader.eachCell((cell) => {
      cell.font = { name: 'Times New Roman', size: 9, bold: true };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF3F3F46' } };
      cell.font = { name: 'Times New Roman', size: 9, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
    });
    const firstDayRow = cursor + 1;
    displayDays(group.rows).forEach((day, dayIndex) => {
      const rowNumber = firstDayRow + dayIndex;
      const excelRow = sheet.getRow(rowNumber);
      excelRow.height = 62;
      const dayCell = sheet.getCell(rowNumber, 2);
      dayCell.value = day;
      dayCell.font = { name: 'Times New Roman', size: 10, bold: true };
      dayCell.alignment = { horizontal: 'center', vertical: 'middle' };
      dayCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD1D5DB' } };
      dayCell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
      slots.forEach((_, slotIndex) => {
        const cell = sheet.getCell(rowNumber, slotIndex + 3);
        cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
      });
      group.rows.filter((item) => item.dayIndex === dayIndex).forEach((item) => {
        const startColumn = 3 + ((minutesFromTime(item.start) - gridStartMinutes) / 30);
        const endColumn = startColumn + Math.max(1, (minutesFromTime(item.end) - minutesFromTime(item.start)) / 30) - 1;
        if (endColumn > startColumn) sheet.mergeCells(rowNumber, startColumn, rowNumber, endColumn);
        const cell = sheet.getCell(rowNumber, startColumn);
        cell.value = [item.course, item.borrowedCourse && item.courseDepartment ? `Course borrowed from ${item.courseDepartment}` : '', item.teacher, item.crossDepartmentTeacher && item.teacherDepartment ? `Teacher borrowed from ${item.teacherDepartment}` : '', item.room, item.borrowedRoom && item.roomDepartment ? `${item.roomType === 'lab' ? 'Lab' : 'Room'} borrowed from ${item.roomDepartment}` : ''].filter(Boolean).join('\n');
        cell.font = { name: 'Times New Roman', size: 10, bold: true, color: { argb: item.borrowed ? 'FF991B1B' : 'FF111827' } };
        cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: item.borrowed ? 'FFFECACA' : subjectColor(item.course).excel } };
        cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
      });
    });
    sheet.mergeCells(firstDayRow, 1, firstDayRow + displayDays(group.rows).length - 1, 1);
    const semesterCell = sheet.getCell(firstDayRow, 1);
    semesterCell.value = `${group.semester}\nSection ${group.section}`;
    semesterCell.font = { name: 'Times New Roman', size: 10, bold: true };
    semesterCell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    semesterCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3F4F6' } };
    semesterCell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
    const breakStartColumn = 3 + ((breakStartMinutes - gridStartMinutes) / 30);
    const breakEndColumn = 3 + ((breakEndMinutes - gridStartMinutes) / 30) - 1;
    sheet.mergeCells(firstDayRow, breakStartColumn, firstDayRow + displayDays(group.rows).length - 1, breakEndColumn);
    const breakCell = sheet.getCell(firstDayRow, breakStartColumn);
    breakCell.value = 'BREAK';
    breakCell.font = { name: 'Times New Roman', size: 11, bold: true };
    breakCell.alignment = { horizontal: 'center', vertical: 'middle', textRotation: 90 };
    breakCell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
    cursor = firstDayRow + displayDays(group.rows).length;
    const catalogHeader = sheet.getRow(cursor);
    catalogHeader.values = ['Subject Code', 'Subject Name', 'Semester', 'Contact Hours', 'Credit Hours', 'Course Instructor', 'Room / Location'];
    catalogHeader.font = { name: 'Times New Roman', size: 9, bold: true, color: { argb: 'FFFFFFFF' } };
    catalogHeader.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF3F3F46' } };
    catalogHeader.alignment = { horizontal: 'center', vertical: 'middle' };
    const uniqueCourses = [...new Map(group.rows.map((item) => [item.course, item])).values()];
    uniqueCourses.forEach((item) => {
      const catalogRow = sheet.addRow([item.courseCode || '-', `${item.course}${item.borrowedCourse && item.courseDepartment ? `\nCourse borrowed from ${item.courseDepartment}` : ''}`, group.semester, item.contactHours, item.creditHours, `${item.teacher}${item.crossDepartmentTeacher && item.teacherDepartment ? `\nTeacher borrowed from ${item.teacherDepartment}` : ''}`, `${item.room}${item.borrowedRoom && item.roomDepartment ? `\n${item.roomType === 'lab' ? 'Lab' : 'Room'} borrowed from ${item.roomDepartment}` : ''}`]);
      catalogRow.font = { name: 'Times New Roman', size: 9 };
      catalogRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: item.borrowed ? 'FFFECACA' : subjectColor(item.course).excel } };
      catalogRow.alignment = { vertical: 'middle', wrapText: true };
      catalogRow.eachCell((cell) => { cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } }; });
    });
    cursor += uniqueCourses.length + 2;
  });

  const details = workbook.addWorksheet('Session details', { views: [{ state: 'frozen', ySplit: 1 }] });
  const header = details.addRow(['Department', 'Semester', 'Section', 'Day', 'Start', 'End', 'Course', 'Teacher', 'Room', 'Room type']);
  header.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF243B66' } };
  header.alignment = { vertical: 'middle', horizontal: 'center' };
  header.height = 24;
  rows.forEach((item) => {
    const row = details.addRow([item.department, item.semester, item.section, item.day, item.start, item.end, `${item.course}${item.borrowedCourse && item.courseDepartment ? `\nCourse borrowed from ${item.courseDepartment}` : ''}`, `${item.teacher}${item.crossDepartmentTeacher && item.teacherDepartment ? `\nTeacher borrowed from ${item.teacherDepartment}` : ''}`, `${item.room}${item.borrowedRoom && item.roomDepartment ? `\n${item.roomType === 'lab' ? 'Lab' : 'Room'} borrowed from ${item.roomDepartment}` : ''}`, item.roomType]);
    row.font = { name: 'Arial', size: 10 };
    row.alignment = { vertical: 'middle' };
    row.getCell(7).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: item.borrowedCourse ? 'FFFECACA' : subjectColor(item.course).excel } };
    if (item.crossDepartmentTeacher) row.getCell(8).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFECACA' } };
    if (item.borrowedRoom) row.getCell(9).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFECACA' } };
  });
  details.autoFilter = { from: 'A1', to: `J${Math.max(1, rows.length + 1)}` };
  [22, 12, 11, 12, 9, 9, 38, 25, 24, 12].forEach((width, index) => { details.getColumn(index + 1).width = width; });
  details.getColumn(7).alignment = { wrapText: true, vertical: 'middle' };
  details.getColumn(8).alignment = { wrapText: true, vertical: 'middle' };
  const buffer = await workbook.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `ssms-timetable-${audience}-${new Date().toISOString().slice(0, 10)}.xlsx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export default function TimetableGenerator({ catalog, role, onGenerated, dataSource = 'system', storageScope = 'anonymous', institutionName = '', leadingSteps = [] }) {
  const [status, setStatus] = useState({ pending: false, error: '', success: '', warnings: [], diagnostics: [], attempt: 0, maxAttempts: 3, progress: 0, remainingSeconds: 300 });
  const [generated, setGenerated] = useState(null);
  const [editedRows, setEditedRows] = useState([]);
  const [editBackup, setEditBackup] = useState([]);
  const [editing, setEditing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [viewAudience, setViewAudience] = useState('admin');
  const [applying, setApplying] = useState(false);
  const [applied, setApplied] = useState(false);
  // Each step has its own address (?step=<id>), so browser Back/Forward and refresh
  // keep the operator's place; the session copy covers links that drop the query.
  const [searchParams, setSearchParams] = useSearchParams();
  const [storedStep, setStoredStep] = useStickyState('', `irid.timetable-wizard.v2:${dataSource}:${storageScope}`);
  const requestedStep = searchParams.get('step') || storedStep;
  const goToStep = (stepId, { replace = false } = {}) => {
    setStoredStep(stepId);
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      next.set('step', stepId);
      return next;
    }, { replace });
  };
  const [confirmed, setConfirmed] = useState(false);
  const [morningStart, setMorningStart] = useState('08:00');
  const [teachingEnd, setTeachingEnd] = useState('17:00');
  const [searchMinutes, setSearchMinutes] = useState(5);
  const pollTimerRef = useRef(null);
  const restoredGenerationRef = useRef(null);
  const generationStorageKey = `${GENERATION_STORAGE_KEY_PREFIX}:${dataSource}:${storageScope}`;
  const aliveRef = useRef(true);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const readStoredGeneration = () => {
    const current = readGeneration(generationStorageKey);
    if (current) return current;
    const legacyKey = `${LEGACY_GENERATION_STORAGE_KEY_PREFIX}:${storageScope}`;
    const legacy = readGeneration(legacyKey);
    // Adopt the old shared entry only for the data source it was generated from.
    if (!legacy?.snapshot || (legacy.snapshot.data_source || 'system') !== dataSource) return null;
    saveGeneration(generationStorageKey, legacy);
    clearGeneration(legacyKey);
    return legacy;
  };
  const draftFromServer = (draft) => ({
    jobId: draft.job_id, snapshot: draft.snapshot, status: 'completed', sessions: draft.sessions,
    warnings: draft.warnings || [], editedRows: draft.edited_rows ?? undefined, applied: Boolean(draft.applied),
    synced: true, savedAt: Date.now(),
  });
  // Server copy of the shown timetable. `synced` marks a timetable the server
  // already has, so only browser-only (pre-server) timetables upload in full.
  const syncDraft = async (saved) => {
    try {
      await managementApi.saveTimetableDraft(dataSource, {
        job_id: saved.jobId, edited_rows: saved.editedRows ?? null, applied: Boolean(saved.applied),
        ...(saved.synced ? {} : { snapshot: saved.snapshot, sessions: saved.sessions, warnings: saved.warnings || [] }),
      });
      const latest = readGeneration(generationStorageKey);
      if (latest?.jobId === saved.jobId) saveGeneration(generationStorageKey, { ...latest, synced: true });
      return true;
    } catch (error) {
      if (aliveRef.current) {
        setStatus((current) => ({ ...current, error: error.status === 409 ? error.message
          : `Saved in this browser only. The server copy could not be updated: ${error.message}` }));
      }
      return false;
    }
  };
  const departments = catalog.departments || [];
  const departmentAdmin = role === 'department_admin';
  const organizationAdmin = role === 'org_admin' || role === 'owner';
  const [selectedDepartmentIds, setSelectedDepartmentIds] = useState(() => departmentAdmin ? departments.map((item) => item.id) : []);
  useEffect(() => {
    const valid = new Set(departments.map((item) => item.id));
    setSelectedDepartmentIds((current) => departmentAdmin
      ? departments.map((item) => item.id)
      : current.filter((id) => valid.has(id)));
  }, [departmentAdmin, catalog.departments]);
  const selected = useMemo(() => new Set(selectedDepartmentIds), [selectedDepartmentIds]);
  const scopedDepartments = departments.filter((item) => selected.has(item.id));
  const scopedCatalogCourses = (catalog.courses || []).filter((item) => selected.has(item.departmentId));
  const scopedCourseIds = new Set(scopedCatalogCourses.map((item) => item.id));
  // The catalog intentionally returns visiting faculty and explicitly shared rooms.
  // Keep those resources when they serve one of the selected departments.
  const scopedTeachers = (catalog.teachers || []).filter((item) => organizationAdmin || selected.has(item.departmentId)
    || (item.approvedCourseIds || []).some((courseId) => scopedCourseIds.has(courseId)));
  const scopedRooms = (catalog.rooms || []).filter((item) => organizationAdmin || selected.has(item.departmentId)
    || (item.allowedDepartmentIds || []).some((departmentId) => selected.has(departmentId)));
  const activeSemesters = (catalog.semesters || []).filter((semester) => semester.isActive && selected.has(semester.departmentId));
  const calendarDays = activeSemesters.reduce((count, semester) => Math.max(count, Number(semester.activeDays) || 0, ...(semester.activeWeekdays || [])), 5);
  const activeSemesterIds = new Set(activeSemesters.map((item) => item.id));
  const teacherAssignments = catalog.teacherCourseAssignments || [];
  const activeCourses = scopedCatalogCourses.filter((course) => course.activeSemesterId).map((course) => ({
    ...course,
    activeSemesterId: course.activeSemesterId,
  })).filter((course) => course.activeSemesterId && teacherAssignments.some((assignment) => assignment.courseId === course.id && assignment.semesterId === course.activeSemesterId));
  const sectionAssignments = catalog.courseSectionAssignments || [];
  const scopedCourses = activeCourses.flatMap((course) => {
    const semesterAssignments = teacherAssignments.filter((assignment) => assignment.courseId === course.id
      && assignment.semesterId === course.activeSemesterId);
    const selectedAssignment = semesterAssignments.find((assignment) => assignment.role === 'primary') || semesterAssignments[0];
    const explicit = sectionAssignments.filter((assignment) => assignment.courseId === course.id
      && assignment.departmentId === course.departmentId
      && assignment.semesterId === course.activeSemesterId
      && scopedTeachers.some((teacher) => teacher.id === assignment.teacherId
        && (teacher.approvedCourseIds || []).includes(course.id)));
    if (explicit.length) {
      return explicit.map((assignment) => ({
        ...course,
        solverId: `${course.id}:${assignment.sectionId}`,
        assignedTeacherId: assignment.teacherId,
        sectionIds: [assignment.sectionId],
      }));
    }
    if (selectedAssignment && scopedTeachers.some((teacher) => teacher.id === selectedAssignment.teacherId)) {
      return [{ ...course, solverId: course.id, assignedTeacherId: selectedAssignment.teacherId, coTeacherIds: [...new Set(semesterAssignments.map((assignment) => assignment.teacherId))], assignmentRole: selectedAssignment.role }];
    }
    return [];
  });
  const scheduledCourseIds = new Set(scopedCourses.map((course) => course.id));
  const missingTeacherCourses = activeCourses.filter((course) => !scheduledCourseIds.has(course.id));
  const missingTeacherAssignments = missingTeacherCourses.length;
  const openAcademicFix = (kind) => {
    try {
      window.sessionStorage.setItem('academic-kind', JSON.stringify(kind));
      window.sessionStorage.setItem('academic-admin-expanded', JSON.stringify(true));
    } catch { /* Navigation still works when browser storage is unavailable. */ }
  };

  const requirements = [
    { label: 'Departments', count: scopedDepartments.length, ok: scopedDepartments.length > 0, help: 'Select at least one participating department.' },
    { label: 'Teachers', count: scopedTeachers.length, ok: scopedTeachers.length > 0, help: scopedTeachers.length ? (organizationAdmin ? 'Organization-wide faculty pool; cross-department use is marked in light red.' : 'Includes home and approved visiting faculty.') : 'No eligible teacher is available in the selected scope. Create a teacher and approve at least one course.', action: !scopedTeachers.length ? { label: 'Add or edit teachers', to: '/administration#academic-scheduling', kind: 'teacher' } : null },
    { label: 'Rooms / labs', count: scopedRooms.length, ok: scopedRooms.length > 0, help: scopedRooms.length ? (organizationAdmin ? 'Home departments are prioritized. As organization administrator, free rooms and labs of any department are used without sharing requests and marked as borrowed.' : 'Includes department rooms and resources shared with your department only with an active sharing grant.') : 'No active room or lab is available. Add one, or approve a shared resource for this department.', action: !scopedRooms.length ? { label: 'Add or edit rooms', to: '/administration#academic-scheduling', kind: 'room' } : null },
    { label: 'Active semesters / batches', count: activeSemesters.length, ok: activeSemesters.length > 0, help: activeSemesters.length ? 'Active semesters included in this timetable.' : 'No selected department has an active semester. Activate the required semester before generating.', action: !activeSemesters.length ? { label: 'Activate semesters', to: '/semester-scheduling', kind: 'semester' } : null },
    { label: 'Active teacher courses', count: activeCourses.length, ok: activeCourses.length > 0, help: activeCourses.length ? 'Only yearly-enrolled courses explicitly activated for the current semester are included.' : 'No teacher course is active for the selected semester. Edit a teacher, enroll the yearly course, and mark it active.', action: !activeCourses.length ? { label: 'Activate teacher courses', to: '/administration#academic-scheduling', kind: 'teacher' } : null },
    { label: 'Teacher-assigned active courses', count: scopedCourses.length, ok: activeCourses.length > 0 && missingTeacherAssignments === 0, help: missingTeacherAssignments ? `${missingTeacherAssignments} active course(s) still need an approved teacher assignment. Edit a teacher and select each course under primary or secondary course approvals.` : 'Every active course has an approved teacher.', details: missingTeacherCourses.map((course) => `${course.code} — ${course.title} · ${course.departmentName || course.departmentId} · semester ${course.academicLevel}`), action: missingTeacherAssignments ? { label: 'Fix teacher assignments', to: '/administration#academic-scheduling', kind: 'teacher' } : null },
  ];
  const ready = requirements.every((item) => item.ok);
  const settings = catalog.daySettings || {};
  useEffect(() => { if (settings.dayStart) setMorningStart(settings.dayStart.slice(0, 5)); }, [settings.dayStart]);
  useEffect(() => { if (settings.dayEnd) setTeachingEnd(settings.dayEnd.slice(0, 5)); }, [settings.dayEnd]);
  const breakStart = (settings.breakStart || '13:00').slice(0, 5);
  const breakDurationMinutes = Number(settings.breakDurationMinutes) || 60;
  const breakEnd = timeAtTick(breakStart, breakDurationMinutes / 30);
  const capacityRows = calculateWeeklyCapacity({
    departments: scopedDepartments,
    courses: scopedCourses,
    rooms: scopedRooms,
    sections: catalog.sections || [],
    organizationAdmin,
    dayStart: morningStart,
    dayEnd: teachingEnd,
    breakStart,
    breakEnd,
    workingDays: calendarDays,
  });
  const capacityTotals = ['lecture', 'lab'].map((type) => {
    const rows = capacityRows.filter((row) => row.type === type);
    const required = rows.reduce((sum, row) => sum + row.required, 0);
    // Each department's need is met by its own accessible rooms (home + granted),
    // so the organization figure is the sum of per-department results.
    const total = rows.reduce((sum, row) => sum + Math.min(row.required, row.total), 0);
    const shortage = rows.reduce((sum, row) => sum + row.shortage, 0);
    const crossDepartmentNeeded = rows.reduce((sum, row) => sum + row.borrowedNeeded, 0);
    return { type, required, total, crossDepartmentNeeded, shortage };
  }).filter((row) => row.required > 0);
  const capacityReady = capacityTotals.every((row) => row.shortage === 0);
  const generationReady = ready && capacityReady;
  // Day settings have exactly one editable source: institution settings for
  // organization administrators, the saved workspace for manual data.
  const canEditDayWindow = dataSource === 'system' && organizationAdmin;
  const timeWindowValid = minutesFromTime(morningStart) < minutesFromTime(breakStart)
    && minutesFromTime(breakStart) < minutesFromTime(breakEnd)
    && minutesFromTime(breakEnd) < minutesFromTime(teachingEnd);
  const generationCatalogSignature = () => catalogSignature({
    ...catalog,
    daySettings: { ...settings, dayStart: morningStart, dayEnd: teachingEnd },
  });

  const buildPayload = () => ({
    data_source: dataSource,
    config: {
      tick_minutes: 30, day_start_time: morningStart, break_start_time: breakStart,
      break_end_time: breakEnd, day_end_time: teachingEnd,
      generation_seed: createGenerationSeed(generated?.snapshot?.config?.generation_seed),
      working_days: DAY_NAMES.slice(0, calendarDays).map((name) => name.slice(0, 3)),
      min_sessions_per_active_day: 2, preferred_sessions_per_active_day: 3, walking_speed_m_per_min: 80,
      constraint_modes: { section_daily_minimum: 'hard', section_idle_gap: 'hard' },
      max_section_idle_minutes: 60,
      max_borrow_distance_m: 1500,
      search_budget_minutes: searchMinutes,
      time_limit_sec: Math.min(300, Math.max(60, selectedDepartmentIds.length * 60)),
      num_workers: 8,
      weights: { borrowed_room_dist: 1, consecutive_days_penalty: 10, teacher_gaps: 0, max_daily_ticks_penalty: 5 },
    },
    departments: (catalog.allDepartments || departments).map((d) => ({ id: d.id, code: d.code, name: d.name, x: 0, y: 0 })),
    teachers: scopedTeachers.map((t) => ({
      id: t.id, name: t.name,
      approved_course_ids: t.approvedCourseIds || [],
      home_dept: t.departmentId,
      max_daily_ticks: 10,
      scheduling_type: t.schedulingType || 'primary',
      ...(t.preferredStart && t.preferredEnd ? {
        preferred_start_time: t.preferredStart.slice(0, 5),
        preferred_end_time: t.preferredEnd.slice(0, 5),
        preference_priority: t.preferencePriority || 'low',
      } : {}),
    })).filter((teacher) => teacher.home_dept),
    rooms: scopedRooms.map((r) => ({
      id: r.id,
      name: r.name || r.code || r.id,
      code: r.code || '',
      dept: r.departmentId,
      type: r.roomType || 'lecture', capacity: r.capacity || 60,
      allowed_departments: r.allowedDepartmentIds || [],
    })).filter((room) => room.dept),
    // Organization-wide visibility does not confer borrowing rights.
    // The gateway verifies current sharing grants.
    enforce_ownership: true,
    batches: activeSemesters.map((s) => ({ id: s.id, dept: s.departmentId, semester: s.name, active_days: (s.activeWeekdays?.length ? s.activeWeekdays : Array.from({ length: Math.min(7, Math.max(1, Number(s.activeDays) || 5)) }, (_, day) => day + 1)).map((day) => Number(day) - 1) })),
    sections: (catalog.sections || []).filter((section) => !section.implicit).map((section) => ({
      id: section.id, batch_id: section.semesterId, name: section.code,
      student_count: Number(section.studentCount) || 1,
    })).filter((section) => activeSemesterIds.has(section.batch_id)),
    courses: scopedCourses.map((c) => ({
      id: c.solverId, source_course_id: c.sourceCourseId || c.id, code: c.code, name: c.title, batch: c.activeSemesterId, owner_department: c.ownerDepartmentId || c.departmentId, credit_hours: c.creditHours || 3,
      teacher: c.assignedTeacherId, co_teacher_ids: c.coTeacherIds || [c.assignedTeacherId], is_merged: false, req_room_type: c.deliveryType === 'lab' ? 'lab' : 'lecture',
      session_hours: Number(c.sessionHours) || (c.deliveryType === 'lab' ? 3 : Number(c.creditHours) === 3 ? 1.5 : Number(c.creditHours)),
      sessions_per_week: Number(c.sessionsPerWeek) || (c.deliveryType !== 'lab' && Number(c.creditHours) === 3 ? 2 : 1),
      assignment_role: c.assignmentRole || (scopedTeachers.find((teacher) => teacher.id === c.assignedTeacherId)?.departmentId === c.departmentId ? 'primary' : 'secondary'),
      ...(c.sectionIds ? { sections: c.sectionIds } : {}),
    })),
  });

  const pollJob = (jobId, snapshot, selectedIds = selectedDepartmentIds, savedCatalogSignature = generationCatalogSignature()) => {
    if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    let consecutiveFailures = 0;
    const stopPolling = () => {
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    };
    const restorePreviousGeneration = () => {
      const saved = readGeneration(generationStorageKey);
      if (saved?.previous) saveGeneration(generationStorageKey, saved.previous);
      else if (saved?.status === 'running') clearGeneration(generationStorageKey);
    };
    const checkJob = async () => {
      try {
        const job = await managementApi.timetableJob(jobId);
        consecutiveFailures = 0;
        if (job.status === 'completed') {
          if (pollTimerRef.current) clearInterval(pollTimerRef.current);
          pollTimerRef.current = null;
          if (job.error) {
            setStatus({ pending: false, error: job.error, success: '', warnings: job.warnings || [], diagnostics: job.diagnostics || [] });
            const saved = readGeneration(generationStorageKey);
            if (saved?.previous) saveGeneration(generationStorageKey, saved.previous);
          } else {
            const completed = { sessions: job.sessions || [], snapshot, institutionName };
            setGenerated(completed);
            setEditedRows(timetableRows(completed));
            setEditing(false);
            setApplied(false);
            setStatus({ pending: false, error: '', success: `Timetable generated (${job.sessions.length} session(s)).${qualityNote(job.quality)}`, warnings: job.warnings || [] });
            goToStep('review');
            // The service saves this result as the server draft when the job
            // completes; if that failed, upload it from here.
            const completedEntry = { jobId, snapshot, selectedDepartmentIds: selectedIds, catalogSignature: savedCatalogSignature, institutionName, status: 'completed', sessions: job.sessions || [], warnings: job.warnings || [], synced: job.draft_saved !== false, savedAt: Date.now() };
            saveGeneration(generationStorageKey, completedEntry);
            if (!completedEntry.synced) await syncDraft(completedEntry);
            await onGenerated?.();
          }
        } else if (job.status === 'failed') {
          if (pollTimerRef.current) clearInterval(pollTimerRef.current);
          pollTimerRef.current = null;
          restorePreviousGeneration();
          if (job.stopped) {
            setStatus({ pending: false, error: '', success: 'Generation stopped. No new timetable was produced; any earlier timetable is still shown below.', warnings: [], diagnostics: [] });
          } else {
            setStatus({ pending: false, error: job.error || 'Timetable generation failed.', success: '', warnings: [], diagnostics: job.diagnostics || [] });
          }
        } else {
          setStatus((current) => ({
            ...current, pending: true, error: '', success: '',
            attempt: Number(job.attempt) || current.attempt || 1,
            maxAttempts: Number(job.max_attempts) || current.maxAttempts || 6,
            // Whole-search progress against the chosen time limit (the job's hard stop).
            progress: Math.max(0, Math.min(100, Number(job.progress) || 0)),
            remainingSeconds: Math.max(0, Number(job.estimated_remaining_seconds) || 0),
            // FR-TIMETABLE-QUEUE-001: set only while the job waits for a free solver.
            queuePosition: job.status === 'queued' ? Math.max(0, Number(job.queue_position) || 0) : 0,
          }));
        }
      } catch (error) {
        if (error.status === 404) {
          stopPolling();
          restorePreviousGeneration();
          setStatus({ pending: false, error: 'The previous generation job is no longer available (it expired or the service restarted). Any earlier completed timetable is shown below; generate again to start a new one.', success: '', warnings: [], diagnostics: [] });
          return;
        }
        if (error.status === 401 || error.status === 403) {
          stopPolling();
          setStatus({ pending: false, error: error.message, success: '', warnings: [], diagnostics: [] });
          return;
        }
        consecutiveFailures += 1;
        if (consecutiveFailures < MAX_POLL_FAILURES) {
          setStatus((current) => ({ ...current, pending: true, error: '', success: '' }));
          return;
        }
        stopPolling();
        setStatus({ pending: false, error: `${error.message} Progress updates stopped; the generation may still be running. Reload this page to resume checking.`, success: '', warnings: [], diagnostics: [] });
      }
    };
    checkJob();
    pollTimerRef.current = setInterval(checkJob, POLL_MS);
  };

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
      // Stopping the poll on unmount must also allow the restore effect to run
      // again; otherwise a remount (React Strict Mode, hot reload) leaves a
      // running job with no progress checks and the bar frozen.
      restoredGenerationRef.current = null;
    };
  }, []);

  // The server draft is the source of truth for the generated timetable; the
  // browser copy tracks a running job and is the fallback when the server
  // cannot be reached.
  const loadSavedGeneration = async (key) => {
    const local = readStoredGeneration();
    let server = null;
    let serverReachable = true;
    try {
      server = await managementApi.timetableDraft(dataSource);
    } catch (error) {
      if (error.status !== 404) serverReachable = false;
    }
    if (!serverReachable) return local;
    if (server) {
      const fromServer = draftFromServer(server);
      const keep = local?.jobId === server.job_id ? { selectedDepartmentIds: local.selectedDepartmentIds, catalogSignature: local.catalogSignature } : {};
      // A still-running newer job keeps polling and shows the saved timetable meanwhile.
      const saved = local?.status === 'running' && local.jobId !== server.job_id
        ? { ...local, previous: fromServer }
        : { ...fromServer, ...keep };
      saveGeneration(key, saved);
      return saved;
    }
    const localCompleted = local?.status === 'completed' ? local : local?.previous?.status === 'completed' ? local.previous : null;
    if (localCompleted?.synced) {
      // The server no longer has it: it was deleted on another device.
      const saved = local.status === 'running' ? { ...local, previous: undefined } : null;
      if (saved) saveGeneration(key, saved); else clearGeneration(key);
      return saved;
    }
    // A timetable saved only in this browser (before server drafts) moves to the server once.
    if (localCompleted) await syncDraft(localCompleted);
    return readGeneration(key) || local;
  };

  useEffect(() => {
    if (restoredGenerationRef.current === generationStorageKey || !departments.length) return;
    const restoreKey = generationStorageKey;
    restoredGenerationRef.current = restoreKey;
    loadSavedGeneration(restoreKey).then((saved) => {
      if (aliveRef.current && restoredGenerationRef.current === restoreKey) restoreGeneration(saved);
    });
  }, [departments, generationStorageKey]);

  const restoreGeneration = (saved) => {
    if (!saved?.jobId || !saved?.snapshot) return;
    // A finished job opens on its results; a running one on its progress.
    goToStep(saved.status === 'completed' ? 'review' : 'generate', { replace: true });
    const availableDepartments = new Set(departments.map((item) => item.id));
    const restoredSelected = (saved.selectedDepartmentIds || saved.snapshot.batches?.map((item) => item.dept) || [])
      .filter((id, index, ids) => availableDepartments.has(id) && ids.indexOf(id) === index);
    if (restoredSelected.length) setSelectedDepartmentIds(restoredSelected);
    if (saved.snapshot.config?.day_start_time) setMorningStart(saved.snapshot.config.day_start_time);
    if (saved.snapshot.config?.search_budget_minutes) setSearchMinutes(Number(saved.snapshot.config.search_budget_minutes));
    if (saved.status === 'completed' && Array.isArray(saved.sessions)) {
      const completed = { sessions: saved.sessions, snapshot: saved.snapshot, institutionName: saved.institutionName ?? institutionName };
      setGenerated(completed);
      setEditedRows(Array.isArray(saved.editedRows) ? saved.editedRows : timetableRows(completed));
      setApplied(Boolean(saved.applied));
      setStatus({ pending: false, error: '', success: `Timetable generated (${saved.sessions.length} session(s)).`, warnings: saved.warnings || [] });
      return;
    }
    if (saved.previous?.status === 'completed' && Array.isArray(saved.previous.sessions)) {
      const previous = { sessions: saved.previous.sessions, snapshot: saved.previous.snapshot, institutionName: saved.previous.institutionName ?? institutionName };
      setGenerated(previous);
      setEditedRows(Array.isArray(saved.previous.editedRows) ? saved.previous.editedRows : timetableRows(previous));
      setApplied(Boolean(saved.previous.applied));
    }
    setStatus({ pending: true, error: '', success: '', warnings: [], diagnostics: [], attempt: 1, maxAttempts: 6, progress: 0, remainingSeconds: (saved.snapshot.config?.search_budget_minutes || 5) * 60 });
    pollJob(saved.jobId, saved.snapshot, restoredSelected, saved.catalogSignature);
  };

  const saveEdits = async () => {
    setEditing(false);
    const saved = readGeneration(generationStorageKey);
    if (saved?.status !== 'completed') return;
    const updated = { ...saved, editedRows, savedAt: Date.now() };
    saveGeneration(generationStorageKey, updated);
    await syncDraft(updated);
  };

  const stopGeneration = async () => {
    const jobId = readGeneration(generationStorageKey)?.jobId;
    if (!jobId || status.stopping) return;
    setStatus((current) => ({ ...current, stopping: true }));
    try {
      await managementApi.cancelTimetableJob(jobId);
      // Polling observes the stopped job and restores the previous timetable.
    } catch (error) {
      setStatus((current) => ({ ...current, stopping: false, error: `Could not stop generation: ${error.message}` }));
    }
  };

  const generate = async () => {
    setStatus({ pending: true, error: '', success: '', warnings: [], diagnostics: [], attempt: 1, maxAttempts: 6, progress: 0, remainingSeconds: searchMinutes * 60 });
    setEditing(false);
    // The shown timetable (and whether it is applied) stays until a new one succeeds.
    try {
      if (!timeWindowValid) throw new Error('Day start must be before the break, and teaching end must be after the break. Use 30-minute time boundaries.');
      if (dataSource === 'system' && organizationAdmin) {
        await managementApi.updateDaySettings({
          dayStart: morningStart,
          dayEnd: teachingEnd,
          breakStart,
          breakDurationMinutes,
        });
      }
      const snapshot = buildPayload();
      const { job_id: jobId } = await managementApi.generateTimetable(snapshot);
      const signature = generationCatalogSignature();
      const saved = readGeneration(generationStorageKey);
      const previous = saved?.status === 'completed' ? saved : saved?.previous;
      saveGeneration(generationStorageKey, { jobId, snapshot, selectedDepartmentIds, catalogSignature: signature, institutionName, status: 'running', previous, savedAt: Date.now() });
      pollJob(jobId, snapshot, selectedDepartmentIds, signature);
    } catch (error) {
      setStatus({ pending: false, error: error.message, success: '', warnings: [], diagnostics: [] });
    }
  };
  const generatedRows = editedRows.length ? editedRows : timetableRows(generated);
  const reviewWarnings = (status.warnings || []).filter((warning) => (
    !warning.startsWith('[CAPACITY]')
    && !(warning.startsWith('[OPTIMIZATION]') && warning.includes('reliability path'))
  ));
  const updateGeneratedRow = (sourceIndex, field, value) => setEditedRows((rows) => rows.map((row) => (
    row.sourceIndex === sourceIndex
      ? { ...row, [field]: value, ...(field === 'day' ? { dayIndex: DAY_NAMES.indexOf(value) } : {}) }
      : row
  )));
  const startEditing = () => {
    setEditBackup(generatedRows.map((row) => ({ ...row })));
    setEditing(true);
  };
  const cancelEditing = () => {
    setEditedRows(editBackup);
    setEditing(false);
  };
  const downloadExcel = async (audience) => {
    if (!generatedRows.length || exporting) return;
    setExporting(audience);
    try {
      await exportTimetable(audience === 'student' ? studentTimetableRows(generatedRows) : generatedRows, audience);
    } catch {
      setStatus((current) => ({ ...current, error: 'The Excel timetable could not be exported. Try again.' }));
    } finally {
      setExporting(false);
    }
  };
  const applyTimetable = async () => {
    if (!generatedRows.length || applying || editing) return;
    setApplying(true);
    setStatus((current) => ({ ...current, error: '', success: '' }));
    try {
      const result = await managementApi.applyGeneratedTimetable({
        catalogSignature: generationCatalogSignature(),
        sessions: generatedRows.map((row) => ({
          courseId: row.courseId,
          semesterId: row.semesterId,
          departmentId: row.departmentId,
          teacherId: row.teacherId,
          teacherIds: row.teacherIds,
          roomId: row.roomId,
          sectionIds: row.sectionIds,
          dayOfWeek: row.dayIndex + 1,
          startTime: row.start,
          endTime: row.end,
        })),
      });
      const saved = readGeneration(generationStorageKey);
      // While a newer job runs, the shown (and now applied) timetable is `previous`.
      const shown = saved?.status === 'completed' ? saved : saved?.previous;
      if (shown) {
        const updated = { ...shown, applied: true, savedAt: Date.now() };
        saveGeneration(generationStorageKey, saved.status === 'completed' ? updated : { ...saved, previous: updated });
      }
      setApplied(true);
      setStatus((current) => ({ ...current, success: `Timetable applied. ${result.entriesCreated} class slot(s) are now active${result.entriesReplaced ? ` and ${result.entriesReplaced} previous slot(s) were replaced` : ''}. Teacher dashboards now follow this timetable${result.teachersNotified ? `, and ${result.teachersNotified} teacher(s) whose classes changed were notified` : ''}.` }));
      if (shown) await syncDraft({ ...shown, applied: true });
      await onGenerated?.();
    } catch (error) {
      setStatus((current) => ({ ...current, error: error.message }));
    } finally {
      setApplying(false);
    }
  };
  // A generated timetable persists on every device until its owner deletes it
  // here (FR-TIMETABLE-DRAFT-001); deleting is confirmed and removes the server copy.
  const deleteTimetable = async () => {
    if (deleting) return;
    const saved = readGeneration(generationStorageKey);
    const shown = saved?.status === 'completed' ? saved : saved?.previous;
    setDeleting(true);
    try {
      await managementApi.deleteTimetableDraft(dataSource, shown?.jobId);
    } catch (error) {
      if (error.status !== 404) {
        setDeleting(false);
        setConfirmingDelete(false);
        setStatus((current) => ({ ...current, success: '', error: `The timetable was not deleted. ${error.message}` }));
        return;
      }
    }
    if (saved?.status === 'running') saveGeneration(generationStorageKey, { ...saved, previous: undefined });
    else clearGeneration(generationStorageKey);
    setDeleting(false);
    setConfirmingDelete(false);
    setGenerated(null);
    setEditedRows([]);
    setEditBackup([]);
    setEditing(false);
    setApplied(false);
    setStatus((current) => ({
      ...current,
      error: '',
      warnings: [],
      success: applied
        ? 'Generated timetable deleted. The applied timetable remains active.'
        : 'Generated timetable deleted.',
    }));
  };

  // Wizard steps owned by the generator; the page and workspace prepend their own.
  const resultsVisible = status.pending || generatedRows.length > 0;
  // `issue` is the real completion state (shown in the step bar and on Generate);
  // `blocker` stops Next, but is relaxed while results are shown so they stay reachable.
  const scopeIssue = selectedDepartmentIds.length === 0 ? 'Select at least one department.' : !timeWindowValid ? 'Fix the teaching day times.' : '';
  const checkIssue = !generationReady ? 'Fix the items marked in red.' : !confirmed ? 'Tick the confirmation box at the bottom.' : '';
  const scopeBlocker = resultsVisible ? '' : scopeIssue && `${scopeIssue} Then continue.`;
  const checkBlocker = resultsVisible ? '' : checkIssue && `${checkIssue} Then continue.`;
  const scopeStepIndex = leadingSteps.length;
  const generateNeeds = scopeIssue ? { stepId: 'scope', number: scopeStepIndex + 1, title: 'Departments & hours', issue: scopeIssue }
    : checkIssue ? { stepId: 'check', number: scopeStepIndex + 2, title: 'Check resources', issue: checkIssue } : null;
  const generateBlocked = status.pending || !timeWindowValid || selectedDepartmentIds.length === 0 || !generationReady || !confirmed;
  const scopeStep = <>
        {departmentAdmin ? <div className="rounded-md bg-primary-soft p-md text-body-sm"><span className="block text-caption font-semibold uppercase tracking-wider text-primary">Department scope</span><span className="font-semibold">{departments.map((item) => `${item.code} — ${item.name}`).join(', ') || 'No assigned department'}</span></div> : <fieldset className="space-y-xs"><legend className="text-label-md">Departments to generate</legend><details className="relative"><summary className="input-flat flex min-h-[44px] cursor-pointer list-none items-center justify-between rounded-md px-md py-sm"><span>{selectedDepartmentIds.length === departments.length && departments.length ? `All departments (${departments.length})` : `${selectedDepartmentIds.length} department(s) selected`}</span><span aria-hidden="true">⌄</span></summary><div className="absolute z-20 mt-xs max-h-72 w-full overflow-y-auto rounded-md border border-border-subtle bg-surface-elevated p-sm shadow-lg"><label className="flex min-h-[44px] items-center gap-sm px-sm font-semibold"><input type="checkbox" checked={departments.length > 0 && selectedDepartmentIds.length === departments.length} onChange={(event) => setSelectedDepartmentIds(event.target.checked ? departments.map((item) => item.id) : [])} />Select all departments</label>{departments.map((department) => <label key={department.id} className="flex min-h-[44px] items-center gap-sm px-sm"><input type="checkbox" checked={selected.has(department.id)} onChange={(event) => setSelectedDepartmentIds((current) => event.target.checked ? [...current, department.id] : current.filter((id) => id !== department.id))} />{department.code} — {department.name}</label>)}</div></details></fieldset>}
        <div className="grid gap-md rounded-md border border-border-subtle bg-surface-base p-md sm:grid-cols-3">
          <label className="space-y-xs text-label-md"><span>Morning classes start</span><input type="time" step="1800" className="input-flat min-h-[44px] w-full rounded-md px-md" value={morningStart} onChange={(event) => setMorningStart(event.target.value)} disabled={status.pending || !canEditDayWindow} /></label>
          <label className="space-y-xs text-label-md"><span>Teaching day ends</span><input type="time" step="1800" className="input-flat min-h-[44px] w-full rounded-md px-md" value={teachingEnd} onChange={(event) => setTeachingEnd(event.target.value)} disabled={status.pending || !canEditDayWindow} /></label>
          <div className="text-body-sm"><span className="block text-label-md">Daily schedule rules</span><p className="mt-xs text-on-surface-muted">Break: {displayTime(minutesFromTime(breakStart))}–{displayTime(minutesFromTime(breakEnd))}. Teaching ends at {displayTime(minutesFromTime(teachingEnd))}; no session may overlap the break.</p>{!timeWindowValid && <p role="alert" className="mt-xs font-semibold text-status-error">Start must be before the break and end must be after it.</p>}{canEditDayWindow && dataSource === 'system' && <p className="mt-xs text-caption text-on-surface-muted">These times are saved as institution settings when generation starts.</p>}{dataSource === 'manual' && <p className="mt-xs text-caption text-on-surface-muted">Edit these times in the Teaching day step; they are saved with your workspace.</p>}</div>
        </div>
    {dataSource === 'system' && <div><Link to="/administration#academic-scheduling" onClick={() => openAcademicFix('teacher')} className="btn-secondary inline-flex min-h-[44px] items-center gap-sm rounded-md px-md"><Pencil className="h-4 w-4" aria-hidden="true" />Configure teacher time preferences</Link></div>}
  </>;
  const checkStep = <>
          <div role="status" className={`flex flex-wrap items-center justify-between gap-sm rounded-md border-l-4 px-md py-sm text-body-sm ${generationReady ? 'border-status-success bg-surface-base' : 'border-status-warning bg-status-warning-bg'}`}>
            <span><strong>{generationReady ? 'Ready to generate.' : `Fix ${requirements.filter((item) => !item.ok).length} input group${requirements.filter((item) => !item.ok).length === 1 ? '' : 's'} before generating.`}</strong> {requirements.filter((item) => item.ok).length} of {requirements.length} input groups ready.</span>
          </div>
        <div className="space-y-sm rounded-lg border border-border-subtle bg-surface-base p-md">{requirements.map(({ label, count, help, ok, details, action }) => <div key={label} className={`flex items-start gap-sm rounded-md p-sm text-body-sm ${ok ? '' : 'border border-status-error-border bg-status-error-bg'}`}><CheckCircle2 className={`mt-0.5 h-4 w-4 shrink-0 ${ok ? 'text-status-success' : 'text-status-error'}`} aria-hidden="true" /><div className="min-w-0 flex-1"><span className="font-semibold">{label}: {count}</span><p className="text-caption text-on-surface-muted">{help}</p>{details?.length > 0 && <ul className="mt-xs list-disc space-y-xs pl-lg text-caption text-on-surface">{details.map((detail) => <li key={detail}>{detail}</li>)}</ul>}{action && <Link to={action.to} onClick={() => openAcademicFix(action.kind)} className="btn-secondary mt-sm inline-flex min-h-[40px] items-center rounded-md px-md">{action.label}</Link>}</div></div>)}
          {capacityRows.length > 0 && <section className={`rounded-md border p-sm ${capacityReady ? 'border-border-subtle' : 'border-status-error-border bg-status-error-bg'}`} aria-labelledby="weekly-capacity-title">
            <div className="flex flex-wrap items-start justify-between gap-sm"><div><h4 id="weekly-capacity-title" className="font-semibold text-on-surface">Weekly room and lab hours</h4><p className="text-caption text-on-surface-muted">Required course-session hours must fit available hours. Home resources are used first; organization resources cover the remaining need across all five working days, including Friday.</p></div><span className={`rounded-full px-sm py-xs text-caption font-semibold ${capacityReady ? 'bg-status-success-bg text-status-success' : 'bg-status-error-bg text-status-error'}`}>{capacityReady ? 'Capacity available' : 'Capacity shortage'}</span></div>
            <div className="mt-sm grid gap-sm sm:grid-cols-2">{capacityTotals.map((row) => <div key={`total-${row.type}`} className="rounded-md border border-border-subtle bg-surface-raised p-sm"><p className="text-caption font-semibold uppercase tracking-wide text-on-surface-muted">Organization {row.type} hours</p><p className="mt-xs text-body-sm text-on-surface"><span className="font-semibold">{row.required.toFixed(1)} h required</span> / {row.total.toFixed(1)} h accommodated</p><p className={`mt-xs text-caption font-medium ${row.shortage > 0 ? 'text-status-error' : 'text-status-success'}`}>{row.shortage > 0 ? `${row.shortage.toFixed(1)} additional hours required` : 'All required hours fit'}{row.crossDepartmentNeeded > 0 ? ` · ${row.crossDepartmentNeeded.toFixed(1)} h assigned through cross-department borrowing` : ''}</p></div>)}</div>
            <div className="mt-sm overflow-x-auto" tabIndex="0" aria-label="Weekly room and lab capacity comparison"><table className="w-full min-w-[760px] text-left text-caption"><thead><tr className="border-b border-border-subtle text-on-surface-muted"><th className="p-xs">Department</th><th className="p-xs">Resource</th><th className="p-xs text-right">Required</th><th className="p-xs text-right">Home</th><th className="p-xs text-right">Borrowable</th><th className="p-xs text-right">Total</th><th className="p-xs text-right">Result</th></tr></thead><tbody>{capacityRows.map((row) => <tr key={`${row.departmentId}-${row.type}`} className="border-b border-border-subtle last:border-0"><td className="p-xs font-medium text-on-surface">{row.departmentName}</td><td className="p-xs capitalize">{row.type}</td><td className="p-xs text-right">{row.required.toFixed(1)} h</td><td className="p-xs text-right">{row.home.toFixed(1)} h</td><td className="p-xs text-right">{row.borrowedAvailable.toFixed(1)} h</td><td className="p-xs text-right">{row.total.toFixed(1)} h</td><td className={`p-xs text-right font-semibold ${row.shortage > 0 ? 'text-status-error' : 'text-status-success'}`}>{row.shortage > 0 ? `${row.shortage.toFixed(1)} h short` : row.borrowedNeeded > 0 ? `${row.borrowedNeeded.toFixed(1)} h borrowed` : 'Home fits'}</td></tr>)}</tbody></table></div>
            {!capacityReady && <Link to="/administration#academic-scheduling" onClick={() => openAcademicFix('room')} className="btn-secondary mt-sm inline-flex min-h-[40px] items-center rounded-md px-md">Add or edit rooms and labs</Link>}
          </section>}
          <label className="mt-md flex items-start gap-sm border-t border-border-subtle pt-md text-body-sm"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} className="mt-1 h-4 w-4" /><span>I verified these resources and understand the generator will create timetable sessions from the current catalog.</span></label></div>
  </>;
  const generateStep = <>
    <p className="text-body-sm text-on-surface-muted">Runs the constraint solver over the checked departments, teachers, rooms, semesters and courses using the organization timetable rules. You can leave this page while it runs.</p>
        <label className="block max-w-sm space-y-xs rounded-md border border-primary/30 bg-primary-soft p-md text-label-md"><span className="font-semibold">Search time limit</span><select className="input-flat min-h-[44px] w-full rounded-md px-md" value={searchMinutes} onChange={(event) => setSearchMinutes(Number(event.target.value))} disabled={status.pending}>{SEARCH_MINUTE_OPTIONS.map((minutes) => <option key={minutes} value={minutes}>{minutes} minutes{minutes === 5 ? ' (default)' : ''}</option>)}</select><span className="block text-caption font-normal text-on-surface-muted">Longer searches fit large timetables better. If the limit is reached, generation stops with a clear time-out message.</span></label>
        <button
          type="button"
          onClick={() => { if (!generateBlocked) generate(); }}
          disabled={generateBlocked}
          className="btn-primary min-h-[44px] px-lg rounded-md inline-flex items-center gap-sm disabled:opacity-50"
        >
          {status.pending ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Wand2 className="w-4 h-4" aria-hidden="true" />}
          {status.pending ? 'Generating…' : 'Generate timetable'}
        </button>
    {generateBlocked && !status.pending && generateNeeds && <div role="status" className="flex flex-wrap items-center gap-sm rounded-md border-l-4 border-status-warning bg-status-warning-bg px-md py-sm text-body-sm">
      <span><strong>Generate is not available yet.</strong> Step {generateNeeds.number} ({generateNeeds.title}): {generateNeeds.issue}</span>
      <button type="button" onClick={() => goToStep(generateNeeds.stepId)} className="btn-secondary min-h-[44px] rounded-md px-md">Go to Step {generateNeeds.number}: {generateNeeds.title}</button>
    </div>}
        {status.error && <StatusBanner type="error" message={status.error} onDismiss={() => setStatus((s) => ({ ...s, error: '' }))} />}
        {status.error && status.diagnostics?.length > 0 && <section className="rounded-md border border-status-error-border bg-surface-base p-md" aria-labelledby="timetable-repair-title">
          <h4 id="timetable-repair-title" className="font-semibold text-on-surface">How to resolve this</h4>
          <div className="mt-sm grid gap-sm md:grid-cols-3">
            {status.diagnostics.map((diagnostic) => <div key={`${diagnostic.kind}-${diagnostic.title}`} className="rounded-md border border-border-subtle p-sm">
              <p className="text-body-sm font-semibold text-on-surface">{diagnostic.title}</p>
              <p className="mt-xs text-caption text-on-surface-muted">{diagnostic.message}</p>
              <Link to={diagnostic.path} onClick={() => diagnostic.editor && openAcademicFix(diagnostic.editor)} className="btn-secondary mt-sm inline-flex min-h-[40px] items-center rounded-md px-md">Open settings</Link>
            </div>)}
          </div>
        </section>}
        {status.pending && <div className="rounded-md border border-primary/30 bg-primary-soft p-md" role="status" aria-live="polite">
          <div className="flex flex-wrap items-center justify-between gap-sm text-body-sm">
            <span className="font-semibold text-on-surface">{status.queuePosition > 0 ? `Waiting in line: position ${status.queuePosition}` : `Generation attempt ${status.attempt || 1} of up to ${status.maxAttempts || 6}`}</span>
            <span className="flex items-center gap-sm text-on-surface-muted">{status.stopping ? 'Stopping…' : status.queuePosition > 0 ? 'Not started yet' : `${status.progress || 0}% of the ${searchMinutes}-minute limit · ${Math.ceil((status.remainingSeconds || 0) / 60)} min left`}
              <button type="button" onClick={stopGeneration} disabled={status.stopping} className="btn-secondary inline-flex min-h-[44px] items-center gap-xs rounded-md px-md text-status-error disabled:opacity-50"><Square className="h-4 w-4" aria-hidden="true" />{status.stopping ? 'Stopping…' : 'Stop generation'}</button>
            </span>
          </div>
          {status.queuePosition > 0
            ? <p className="mt-sm text-body-sm text-on-surface">{status.queuePosition > 1 ? `${status.queuePosition - 1} generation(s) are ahead of yours.` : 'Yours is next.'} It starts as soon as a solver is free, and your {searchMinutes}-minute search time starts only then.</p>
            : <progress className="mt-sm h-2 w-full accent-primary" value={status.progress || 0} max="100" aria-label={`Timetable search progress, ${status.progress || 0}% of the ${searchMinutes}-minute limit`} />}
          <p className="mt-xs text-caption text-on-surface-muted">Generation stops automatically when the {searchMinutes}-minute limit is reached. Failed attempts retry automatically with a different scheduling order and the time still left. You may close this tab and return.</p>
        </div>}
  </>;
  const reviewStep = <>
        {status.success && <StatusBanner type="success" message={status.success} onDismiss={() => setStatus((s) => ({ ...s, success: '' }))} />}
        {reviewWarnings.length > 0 && <section className="rounded-lg border-l-2 border-status-info-border bg-status-info-bg px-md py-sm text-status-info" role="status" aria-live="polite" aria-labelledby="generation-review-title">
          <div className="flex items-start gap-sm">
            <Info className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <h4 id="generation-review-title" className="text-body-sm font-semibold">Generated successfully — review optional preferences</h4>
              <p className="mt-xs text-caption">Every required session passed the hard-constraint validator. These items do not prevent applying the timetable:</p>
              <ul className="mt-xs list-disc space-y-xs pl-lg text-body-sm">
                {reviewWarnings.map((warning, index) => <li key={`${index}-${warning}`}>{warning.replace(/^\[[A-Z]+\]\s*/, '')}</li>)}
              </ul>
            </div>
          </div>
        </section>}
        {generatedRows.length > 0 && <section className="space-y-sm" aria-labelledby="generated-timetable-title">
          <div className="flex flex-wrap items-center justify-between gap-sm">
            <div><h4 id="generated-timetable-title" className="font-semibold">Generated timetable</h4><p className="text-caption text-on-surface-muted">{generatedRows.length} weekly session(s), organized by department, semester, and section.</p></div>
            <div className="flex flex-wrap gap-sm">
              <button type="button" onClick={() => setConfirmingDelete(true)} disabled={confirmingDelete || deleting} aria-expanded={confirmingDelete} aria-controls="delete-timetable-confirm" title="Delete this generated timetable from every device. Applied timetable entries are not deleted." className="btn-secondary inline-flex min-h-[44px] items-center gap-xs rounded-md px-md text-status-error disabled:opacity-50"><Trash2 className="h-4 w-4" aria-hidden="true" />Delete timetable</button>
              {editing ? <><button type="button" onClick={saveEdits} className="btn-primary inline-flex min-h-[44px] items-center gap-xs rounded-md px-md"><Save className="h-4 w-4" aria-hidden="true" />Save edits</button><button type="button" onClick={cancelEditing} className="btn-secondary inline-flex min-h-[44px] items-center gap-xs rounded-md px-md"><X className="h-4 w-4" aria-hidden="true" />Cancel</button></> : <button type="button" onClick={startEditing} className="btn-secondary inline-flex min-h-[44px] items-center gap-xs rounded-md px-md"><Pencil className="h-4 w-4" aria-hidden="true" />Edit timetable</button>}
              {[['admin', 'Admin Excel', 'With cross-department borrowing details in red'], ['student', 'Student Excel', 'Clean copy for students: no borrowing details']].map(([audience, label, hint]) => <button key={audience} type="button" onClick={() => downloadExcel(audience)} disabled={Boolean(exporting) || editing} title={editing ? 'Save or cancel edits before exporting' : hint} className="btn-secondary inline-flex min-h-[44px] items-center gap-xs rounded-md px-md disabled:opacity-50">
                {exporting === audience ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Download className="h-4 w-4" aria-hidden="true" />}
                {exporting === audience ? 'Preparing Excel…' : label}
              </button>)}
              {dataSource === 'system' && <button type="button" onClick={applyTimetable} disabled={applying || editing || applied} title={applied ? 'This generated timetable is already applied' : editing ? 'Save or cancel edits before applying' : 'Persist this generated timetable and assign its slots'} className="btn-primary inline-flex min-h-[44px] items-center gap-xs rounded-md px-md disabled:opacity-50">
                {applying ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Check className="h-4 w-4" aria-hidden="true" />}
                {applying ? 'Applying…' : applied ? 'Timetable applied' : 'Apply timetable'}
              </button>}
            </div>
          </div>
          {confirmingDelete && <div id="delete-timetable-confirm" role="alertdialog" aria-labelledby="delete-timetable-title" aria-describedby="delete-timetable-text" className="flex flex-wrap items-center gap-sm rounded-md border-l-4 border-status-error bg-status-error-bg px-md py-sm text-body-sm">
            <p className="min-w-0 flex-1"><strong id="delete-timetable-title">Delete this generated timetable?</strong> <span id="delete-timetable-text">It is kept until you delete it, on every device you use. Deleting cannot be undone.{applied ? ' The applied timetable stays active.' : ''}</span></p>
            <button type="button" onClick={deleteTimetable} disabled={deleting} className="btn-secondary inline-flex min-h-[44px] items-center gap-xs rounded-md px-md text-status-error disabled:opacity-50">{deleting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Trash2 className="h-4 w-4" aria-hidden="true" />}{deleting ? 'Deleting…' : 'Delete permanently'}</button>
            <button type="button" autoFocus onClick={() => setConfirmingDelete(false)} disabled={deleting} className="btn-primary inline-flex min-h-[44px] items-center rounded-md px-md disabled:opacity-50">Keep timetable</button>
          </div>}
          {!editing && <div role="radiogroup" aria-label="Timetable view" className="flex flex-wrap items-center gap-sm">
            <span className="text-label-md">View:</span>
            {[['admin', 'Admin (with borrowing details)'], ['student', 'Student']].map(([value, label]) => <label key={value} className="flex min-h-[44px] items-center gap-xs"><input type="radio" name="timetable-view" value={value} checked={viewAudience === value} onChange={() => setViewAudience(value)} />{label}</label>)}
          </div>}
          {!editing && <WeeklyTimetableGrid rows={viewAudience === 'student' ? studentTimetableRows(generatedRows) : generatedRows} />}
          {viewAudience === 'admin' && generatedRows.some((row) => row.borrowed) && <p className="rounded-md border border-red-200 bg-red-50 px-md py-sm text-body-sm text-red-900"><span className="font-semibold">Cross-department borrowing:</span> each light-red entry identifies exactly whether its course, teacher, room, or lab was borrowed and names the owning department.</p>}
          {viewAudience === 'admin' && generatedRows.some((row) => row.borrowed) && <div className="grid gap-xs sm:grid-cols-2" aria-label="Borrowed cross-department resources">
            {generatedRows.filter((row) => row.borrowed).map((row) => <div key={`borrowed-${row.sourceIndex}`} className="rounded-md border border-red-200 bg-red-50 px-sm py-xs text-caption text-red-950">
              <span className="font-semibold">{row.course}</span>
              <ul className="mt-1 list-disc space-y-0.5 pl-lg">{borrowingLabels(row).map((label) => <li key={label}>{label}</li>)}</ul>
            </div>)}
          </div>}
          <h5 className="font-semibold">Editable session details</h5>
          <div className="max-h-96 overflow-auto rounded-md border border-border-subtle">
            <table className="w-full min-w-[1080px] text-left text-body-sm">
              <thead className="sticky top-0 z-10 bg-surface-elevated"><tr><th className="p-sm">Department</th><th>Semester</th><th>Section</th><th>Day</th><th>Start</th><th>End</th><th>Course</th><th>Teacher</th><th>Room</th></tr></thead>
              <tbody>{generatedRows.map((row) => {
                const color = subjectColor(row.course);
                const editClass = 'min-h-[40px] w-full min-w-24 rounded-md border border-border-subtle bg-surface-base px-sm';
                return <tr key={row.sourceIndex} className="border-t border-border-subtle">
                  <td className="p-sm">{row.department}</td>
                  <td>{row.semester}</td>
                  <td>{row.section}</td>
                  <td>{editing ? <select aria-label={`Day for ${row.course}`} className={editClass} value={row.day} onChange={(event) => updateGeneratedRow(row.sourceIndex, 'day', event.target.value)}>{DAY_NAMES.map((day) => <option key={day}>{day}</option>)}</select> : row.day}</td>
                  <td>{editing ? <input aria-label={`Start time for ${row.course}`} type="time" step="1800" className={editClass} value={row.start} onChange={(event) => updateGeneratedRow(row.sourceIndex, 'start', event.target.value)} /> : row.start}</td>
                  <td>{editing ? <input aria-label={`End time for ${row.course}`} type="time" step="1800" className={editClass} value={row.end} onChange={(event) => updateGeneratedRow(row.sourceIndex, 'end', event.target.value)} /> : row.end}</td>
                  <td><><span className="inline-flex min-h-[36px] items-center rounded-md border px-sm py-xs font-semibold text-slate-900" style={{ backgroundColor: color.background, borderColor: color.border }}>{row.course}</span>{row.borrowedCourse && row.courseDepartment ? <span className="block text-caption font-semibold text-red-900">Course borrowed from {row.courseDepartment}</span> : null}</></td>
                  <td>{row.teacher}{row.crossDepartmentTeacher && row.teacherDepartment ? <span className="block text-caption font-semibold text-red-900">Teacher borrowed from {row.teacherDepartment}</span> : null}</td>
                  <td>{row.room}{row.borrowedRoom && row.roomDepartment ? <span className="block text-caption font-semibold text-red-900">{row.roomType === 'lab' ? 'Lab' : 'Room'} borrowed from {row.roomDepartment}</span> : null}</td>
                </tr>;
              })}</tbody>
            </table>
          </div>
        </section>}
    {generatedRows.length === 0 && <div className="space-y-sm rounded-md border border-border-subtle p-md text-body-sm">
      <p>{status.pending ? 'Generation is still running. The timetable appears here when it finishes.' : 'No timetable has been generated yet.'}</p>
      <button type="button" onClick={() => goToStep('generate')} className="btn-secondary min-h-[44px] rounded-md px-md">Go to Generate</button>
    </div>}
  </>;
  const wizardSteps = [
    ...leadingSteps,
    { id: 'scope', title: 'Departments & hours', description: 'Choose which departments to schedule and the teaching hours.', content: scopeStep, blocker: scopeBlocker, issue: scopeIssue },
    { id: 'check', title: 'Check resources', description: 'Confirm teachers, rooms, semesters and weekly capacity are ready.', content: checkStep, blocker: checkBlocker, issue: checkIssue },
    { id: 'generate', title: 'Generate', description: 'Choose the search time and generate. The timetable opens in the next step when it is ready.', content: generateStep,
      blocker: generatedRows.length ? '' : status.pending ? 'Generation is running; the results open automatically when it finishes.' : 'Generate a timetable to continue.',
      blockerTone: status.pending ? 'info' : undefined },
    { id: 'review', title: 'Review & export', description: 'Check the weekly grid, edit sessions, download Excel, or apply the timetable.', content: reviewStep },
  ];
  const stepIndex = Math.max(0, wizardSteps.findIndex((step) => step.id === requestedStep));

  return (
    <section className="flat-card p-lg" aria-label="Timetable generation steps">
      <StepWizard steps={wizardSteps} index={stepIndex} onIndexChange={(index) => goToStep(wizardSteps[index].id)} label="Timetable generation steps" />
    </section>
  );
}
