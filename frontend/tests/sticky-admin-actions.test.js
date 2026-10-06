import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const styles = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
const directory = readFileSync(new URL('../src/components/DepartmentEnrollmentDirectory.jsx', import.meta.url), 'utf8');

test('admin edit and deletion panels stay in document flow and receive direct navigation', () => {
  const panelRule = styles.match(/\.admin-action-panel,\s*\.sticky-action-panel\s*\{[\s\S]*?\}/)?.[0] || '';
  assert.match(panelRule, /position:\s*static/);
  assert.match(panelRule, /scroll-margin-top:\s*6rem/);
  assert.doesNotMatch(panelRule, /position:\s*fixed/);
  assert.match(directory, /actionPanelRef\.current\?\.scrollIntoView/);
  assert.match(directory, /actionPanelRef\.current\?\.focus/);
  assert.match(directory, /aria-labelledby="edit-person-title" className="admin-action-panel/);
  assert.match(directory, /aria-labelledby="delete-person-title" className="admin-action-panel/);
});
