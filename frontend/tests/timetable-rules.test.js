import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import {
  changeCount, draftFromProfile, effectiveRules, parameterError, parameterOptions, resetRule,
  sameDraft, switchPreset, toProfile, updateRule,
} from '../src/lib/timetableRules.js';

// Build the same shape as GET /timetable/rules/catalog from the server's own files.
const rulesDir = new URL('../../timetable/src/timetable/rules/', import.meta.url);
const raw = JSON.parse(readFileSync(new URL('catalog.json', rulesDir), 'utf8'));
const presetFiles = readdirSync(new URL('presets/', rulesDir)).filter((name) => name.endsWith('.json')).sort();
const catalog = {
  ...raw,
  default_preset: 'uet-mardan',
  presets: presetFiles.map((name) => {
    const preset = JSON.parse(readFileSync(new URL(`presets/${name}`, rulesDir), 'utf8'));
    const rules = Object.fromEntries(raw.rules.map((rule) => {
      const entry = preset.rules[rule.id] || {};
      return [rule.id, { mode: entry.mode ?? rule.modes[0], params: { ...(entry.params || {}) }, priority: rule.priority ? entry.priority ?? 'low' : null }];
    }));
    return { id: preset.id, title: preset.title, description: preset.description, rules };
  }),
};
const panel = readFileSync(new URL('../src/components/TimetableRulesPanel.jsx', import.meta.url), 'utf8');
const page = readFileSync(new URL('../src/pages/TimetableProductPage.jsx', import.meta.url), 'utf8');

test('no saved profile starts from the default preset with no changes', () => {
  const draft = draftFromProfile(catalog, null);
  assert.deepEqual(draft, { presetId: 'uet-mardan', changes: {} });
  assert.equal(effectiveRules(catalog, draft.presetId, draft.changes)['section.max_idle_gap'].params.minutes, 60);
});

test('editing stores only differences from the preset', () => {
  let changes = updateRule(catalog, 'uet-mardan', {}, 'section.max_idle_gap', { params: { minutes: 90 } });
  assert.deepEqual(changes, { 'section.max_idle_gap': { params: { minutes: 90 } } });
  changes = updateRule(catalog, 'uet-mardan', changes, 'section.max_idle_gap', { params: { minutes: 60 } });
  assert.deepEqual(changes, {}, 'setting the preset value again removes the change');
  changes = updateRule(catalog, 'uet-mardan', {}, 'teacher.idle_gap', { mode: 'soft', priority: 'high' });
  assert.deepEqual(changes, { 'teacher.idle_gap': { mode: 'soft', priority: 'high' } });
  assert.equal(changeCount(changes), 1);
  assert.deepEqual(resetRule(changes, 'teacher.idle_gap'), {});
});

test('switching preset keeps explicit edits and follows the new preset otherwise', () => {
  const changes = { 'teacher.daily_limit': { params: { hours: 7 } }, 'section.max_idle_gap': { params: { minutes: 120 } } };
  const next = switchPreset(catalog, 'uet-mardan', 'generic-university', changes);
  // 120 minutes is already the general-university value, so only the 7-hour edit remains a change.
  assert.deepEqual(next, { 'teacher.daily_limit': { params: { hours: 7 } } });
  assert.equal(effectiveRules(catalog, 'generic-university', next)['section.daily_minimum'].mode, 'off');
});

test('the saved profile matches the server contract', () => {
  const profile = toProfile(catalog, 'uet-mardan', { 'teacher.daily_limit': { params: { hours: 6 } } });
  assert.deepEqual(profile, { catalog_version: 1, preset: 'uet-mardan', rules: { 'teacher.daily_limit': { params: { hours: 6 } } } });
  assert.equal(sameDraft({ presetId: 'a', changes: { x: { mode: 'off' } } }, { presetId: 'a', changes: { x: { mode: 'off' } } }), true);
  assert.equal(sameDraft({ presetId: 'a', changes: {} }, { presetId: 'b', changes: {} }), false);
});

test('short parameter ranges become selects with only valid values', () => {
  const minutes = catalog.rules.find((rule) => rule.id === 'section.max_idle_gap').params.minutes;
  assert.deepEqual(parameterOptions(minutes), [30, 60, 90, 120, 150, 180, 210, 240]);
  const metres = catalog.rules.find((rule) => rule.id === 'room.borrow_distance').params.metres;
  assert.equal(parameterOptions(metres), null);
  assert.equal(parameterError(metres, 1550), 'Maximum distance must be in steps of 100 m.');
  assert.equal(parameterError(metres, 99999), 'Maximum distance must be between 0 and 20000 m.');
  assert.equal(parameterError(metres, 1500), '');
});

test('every preset value is selectable in the editor', () => {
  for (const preset of catalog.presets) {
    for (const rule of catalog.rules) {
      for (const [name, spec] of Object.entries(rule.params || {})) {
        const value = preset.rules[rule.id].params[name];
        assert.equal(parameterError(spec, value), '', `${preset.id} ${rule.id}.${name}`);
      }
    }
  }
});

test('rule panel is compact, pages one group at a time, and is read-only unless the server grants editing', () => {
  assert.match(page, /<TimetableRulesPanel onStatusChange=\{setRulesStatus\} \/>/);
  assert.match(panel, /setEditable\(Boolean\(loadedProfile\.editable\)\)/);
  assert.match(panel, /Only the organization administrator can change these rules/);
  assert.match(panel, /role="switch"/);
  assert.match(panel, /Review rules group by group/);
  assert.match(panel, /group \{groupIndex \+ 1\} of \{groups\.length\}/);
  assert.match(panel, /Next group: /);
  assert.match(panel, /lock_reason/);
  assert.match(panel, /Review these rules once before your first timetable/);
  assert.match(panel, /Confirm and save rules/);
});

test('an Org Admin must save rules once, and cannot leave unsaved rule changes, before continuing', () => {
  assert.match(panel, /!hasSavedProfile \? 'Save the timetable rules once to continue/);
  assert.match(panel, /dirty \? 'Save or discard your rule changes to continue\.'/);
  assert.match(panel, /onStatusChange\?\.\(\{ blocker \}\)/);
  assert.match(page, /id: 'rules', title: 'Rules', blocker: rulesStatus\.blocker/);
});
