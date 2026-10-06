import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';

test('ExcelJS timetable export preserves section-aware columns and rows', async () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Timetable');
  sheet.addRow(['Department', 'Semester', 'Section', 'Day', 'Start', 'End', 'Course', 'Teacher', 'Room', 'Room type']);
  sheet.addRow(['Computer Science', '1st', 'B', 'Monday', '08:00', '10:00', 'Application of ICT', 'Ms. Alishba', 'CS Classroom 1', 'lecture']);

  const buffer = await workbook.xlsx.writeBuffer();
  const reopened = new ExcelJS.Workbook();
  await reopened.xlsx.load(buffer);
  const output = reopened.getWorksheet('Timetable');

  assert.deepEqual(output.getRow(1).values.slice(1), ['Department', 'Semester', 'Section', 'Day', 'Start', 'End', 'Course', 'Teacher', 'Room', 'Room type']);
  assert.deepEqual(output.getRow(2).values.slice(1), ['Computer Science', '1st', 'B', 'Monday', '08:00', '10:00', 'Application of ICT', 'Ms. Alishba', 'CS Classroom 1', 'lecture']);
});
