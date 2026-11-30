// Timetable rule profile helpers for the rule editor (rule catalog v1).
// The server (timetable service) is authoritative; these helpers only keep the
// editor's draft minimal: a preset id plus the rules that differ from it.

export const RULE_GROUPS = [
  ['core', 'Core rules'], ['time', 'Time'], ['room', 'Rooms and labs'], ['course', 'Courses'],
  ['teacher', 'Teachers'], ['section', 'Students (sections)'], ['placement', 'Pinned sessions'],
  ['preference', 'Preferences'],
];

export const PRIORITY_LABELS = { low: 'Low', medium: 'Medium', high: 'High', maximum: 'Maximum' };

const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

export function presetValues(catalog, presetId) {
  return catalog?.presets?.find((preset) => preset.id === presetId)?.rules || {};
}

export function draftFromProfile(catalog, profile) {
  const known = (catalog?.presets || []).some((preset) => preset.id === profile?.preset);
  return { presetId: known ? profile.preset : catalog?.default_preset, changes: { ...(profile?.rules || {}) } };
}

export function effectiveRules(catalog, presetId, changes) {
  const base = presetValues(catalog, presetId);
  const result = {};
  for (const rule of catalog?.rules || []) {
    const preset = base[rule.id] || { mode: rule.modes[0], params: {}, priority: null };
    const change = changes?.[rule.id] || {};
    result[rule.id] = {
      mode: change.mode ?? preset.mode,
      params: { ...preset.params, ...(change.params || {}) },
      priority: change.priority ?? preset.priority,
    };
  }
  return result;
}

/** Diff one effective value against the preset; returns undefined when equal. */
function diffFromPreset(entry, preset) {
  const diff = {};
  if (entry.mode !== preset.mode) diff.mode = entry.mode;
  const params = Object.fromEntries(Object.entries(entry.params).filter(([name, value]) => preset.params?.[name] !== value));
  if (Object.keys(params).length) diff.params = params;
  if (entry.priority !== preset.priority) diff.priority = entry.priority;
  return Object.keys(diff).length ? diff : undefined;
}

export function updateRule(catalog, presetId, changes, ruleId, patch) {
  const current = effectiveRules(catalog, presetId, changes)[ruleId];
  const next = {
    mode: patch.mode ?? current.mode,
    params: { ...current.params, ...(patch.params || {}) },
    priority: patch.priority ?? current.priority,
  };
  const diff = diffFromPreset(next, presetValues(catalog, presetId)[ruleId] || { mode: next.mode, params: {}, priority: null });
  const { [ruleId]: _removed, ...rest } = changes || {};
  return diff ? { ...rest, [ruleId]: diff } : rest;
}

export function resetRule(changes, ruleId) {
  const { [ruleId]: _removed, ...rest } = changes || {};
  return rest;
}

/** Switching preset keeps the administrator's explicit edits; everything else follows the new preset. */
export function switchPreset(catalog, fromPresetId, toPresetId, changes) {
  const edited = effectiveRules(catalog, fromPresetId, changes);
  const target = presetValues(catalog, toPresetId);
  const next = {};
  for (const ruleId of Object.keys(changes || {})) {
    if (!edited[ruleId] || !target[ruleId]) continue;
    const diff = diffFromPreset(edited[ruleId], target[ruleId]);
    if (diff) next[ruleId] = diff;
  }
  return next;
}

export function changeCount(changes) {
  return Object.keys(changes || {}).length;
}

export function toProfile(catalog, presetId, changes) {
  return { catalog_version: catalog.catalog_version, preset: presetId, rules: changes || {} };
}

export function sameDraft(left, right) {
  return left?.presetId === right?.presetId && same(left?.changes || {}, right?.changes || {});
}

/** Every allowed value of a parameter when the list is short enough for a select; otherwise null. */
export function parameterOptions(spec, limit = 40) {
  const count = Math.floor((spec.max - spec.min) / spec.step + 1e-9) + 1;
  if (count > limit) return null;
  return Array.from({ length: count }, (_, index) => Number((spec.min + index * spec.step).toFixed(4)));
}

export function parameterError(spec, value) {
  if (!Number.isFinite(value)) return `${spec.label} must be a number.`;
  if (value < spec.min || value > spec.max) return `${spec.label} must be between ${spec.min} and ${spec.max} ${spec.unit}.`;
  const steps = (value - spec.min) / spec.step;
  if (Math.abs(steps - Math.round(steps)) > 1e-9) return `${spec.label} must be in steps of ${spec.step} ${spec.unit}.`;
  return '';
}
