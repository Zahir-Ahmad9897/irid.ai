import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const styles = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
const directory = readFileSync(new URL('../src/components/DepartmentEnrollmentDirectory.jsx', import.meta.url), 'utf8');

test('organization-admin edit and deletion panels remain visible in the viewport', () => {
  assert.match(styles, /section\[aria-labelledby='edit-person-title'\]/);
  assert.match(styles, /section\[aria-labelledby='delete-person-title'\]/);
  assert.match(styles, /section\[aria-labelledby\^='remove-semester-title-'\]/);
  assert.match(styles, /form:has\(\[name='room-edit-code'\]\)/);
  assert.match(styles, /form:has\(\[name='course-edit-code'\]\)/);
  assert.match(styles, /form:has\(#replacement-admin-password\)/);
  assert.match(styles, /position:\s*fixed/);
  assert.match(styles, /max-height:\s*calc\(100vh - 6rem\)/);
  assert.match(styles, /overflow-y:\s*auto/);
  assert.match(directory, /aria-labelledby="edit-person-title" className="sticky-action-panel/);
  assert.match(directory, /aria-labelledby="delete-person-title" className="sticky-action-panel/);
});
