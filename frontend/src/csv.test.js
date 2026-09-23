import test from 'node:test';
import assert from 'node:assert/strict';
import { csvCell, toCSV } from './csv.js';

test('neutralizes spreadsheet formulas, including leading whitespace', () => {
  for (const value of ['=1+1', '+SUM(1)', '-10+20', '@NOW()', '\t=1+1']) {
    assert.equal(csvCell(value), `"'${value}"`);
  }
});

test('preserves normal values and escapes quotes', () => {
  assert.equal(toCSV([{ name: 'A "quoted" name', id: 12 }], [
    { key: 'name', label: 'Name' }, { key: 'id', label: 'ID' },
  ]), '"Name","ID"\n"A ""quoted"" name","12"');
});
