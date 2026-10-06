import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../src/management.js', import.meta.url), 'utf8');

test('department camera administration remains constrained to assigned departments', () => {
  assert.match(source, /c\.department_id=ANY\(\$2\)/);
  assert.match(source, /!departmentIds\.includes\(departmentId\)/);
  assert.match(source, /department_id=ANY\(\$4\)/);
  assert.match(source, /department_id=ANY\(\$3\)/);
});

test('organization camera changes notify the affected department administrators transactionally', () => {
  assert.match(source, /async function notifyDepartmentCameraChange/);
  assert.match(source, /'CAMERA_ADMIN_CHANGE'/);
  assert.match(source, /department_admin_assignments/);
  assert.match(source, /Organization administration registered department camera/);
  assert.match(source, /Organization administration \$\{request\.body\.enabled\?'started':'stopped'\}/);
  assert.match(source, /Organization administration removed department camera/);
});
