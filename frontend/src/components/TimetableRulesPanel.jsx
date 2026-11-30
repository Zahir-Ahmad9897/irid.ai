import React, { useEffect, useMemo, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Lock, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { managementApi } from '../management-api.js';
import StatusBanner from './StatusBanner.jsx';
import {
  PRIORITY_LABELS, RULE_GROUPS, changeCount, draftFromProfile, effectiveRules, parameterError,
  parameterOptions, presetValues, resetRule, sameDraft, switchPreset, toProfile, updateRule,
} from '../lib/timetableRules.js';

const SOURCE_HINTS = {
  institution_settings: 'Edit in the Days & weekdays step (system data) or the Teaching day step (manual data).',
  semester_settings: 'Edit the weekdays in the Days & weekdays step (system data) or the Semesters step (manual data).',
};

function ParameterControl({ rule, name, spec, value, disabled, onChange }) {
  const options = parameterOptions(spec);
  const id = `rule-${rule.id}-${name}`;
  const [raw, setRaw] = useState(String(value ?? ''));
  useEffect(() => setRaw(String(value ?? '')), [value]);
  const error = options ? '' : parameterError(spec, Number(raw));
  return (
    <div className="space-y-xs">
      <label htmlFor={id} className="block text-caption font-semibold text-on-surface-muted">{spec.label}</label>
      <div className="flex items-center gap-xs">
        {options ? (
          <select id={id} className="input-flat min-h-[44px] rounded-md px-sm" value={value} disabled={disabled}
            onChange={(event) => onChange(Number(event.target.value))}>
            {options.map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
        ) : (
          <input id={id} type="number" inputMode="decimal" min={spec.min} max={spec.max} step={spec.step}
            className="input-flat min-h-[44px] w-28 rounded-md px-sm" value={raw} disabled={disabled}
            aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined}
            onChange={(event) => {
              setRaw(event.target.value);
              const parsed = Number(event.target.value);
              if (event.target.value !== '' && !parameterError(spec, parsed)) onChange(parsed);
            }} />
        )}
        <span className="text-caption text-on-surface-muted">{spec.unit}</span>
      </div>
      {error && <p id={`${id}-error`} role="alert" className="text-caption text-status-error">{error}</p>}
    </div>
  );
}

function RuleRow({ rule, entry, changed, editable, onUpdate, onReset }) {
  const canSwitch = !rule.locked && rule.modes.includes('off');
  const on = entry.mode !== 'off';
  const switchId = `rule-${rule.id}-on`;
  const controlsDisabled = !editable || rule.locked;
  return (
    <li className={`grid gap-sm border-t border-border-subtle py-sm first:border-t-0 sm:grid-cols-[minmax(0,1fr)_auto] ${changed ? 'bg-primary-soft/40 px-sm' : ''}`}>
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-xs font-semibold text-on-surface">
          {rule.title}
          {changed && <span className="rounded-full border border-primary px-xs text-caption font-semibold text-primary">Changed</span>}
          {!on && <span className="rounded-full border border-border-subtle px-xs text-caption text-on-surface-muted">Off</span>}
        </p>
        <p className="text-caption text-on-surface-muted">{rule.description}</p>
        {rule.locked && (
          <p className="mt-xs flex items-start gap-xs text-caption text-on-surface-muted">
            <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span><span className="font-semibold">{rule.nature === 'hard' ? 'Always required.' : 'Always on.'}</span> {rule.lock_reason} {SOURCE_HINTS[rule.source] || ''}</span>
          </p>
        )}
      </div>
      {!rule.locked && (
        <div className="flex flex-wrap items-end gap-md">
          {canSwitch && (
            <label htmlFor={switchId} className="flex min-h-[44px] items-center gap-xs text-body-sm">
              <input id={switchId} type="checkbox" role="switch" className="h-5 w-5" checked={on} disabled={controlsDisabled}
                aria-describedby={`${switchId}-state`}
                onChange={(event) => onUpdate({ mode: event.target.checked ? rule.nature : 'off' })} />
              <span>{rule.nature === 'hard' ? 'Required' : 'Use'}</span>
              <span id={`${switchId}-state`} className="sr-only">{on ? 'on' : 'off'}</span>
            </label>
          )}
          {Object.entries(rule.params || {}).map(([name, spec]) => (
            <ParameterControl key={name} rule={rule} name={name} spec={spec} value={entry.params[name]}
              disabled={controlsDisabled || !on} onChange={(value) => onUpdate({ params: { [name]: value } })} />
          ))}
          {rule.priority && (
            <div className="space-y-xs">
              <label htmlFor={`rule-${rule.id}-priority`} className="block text-caption font-semibold text-on-surface-muted">Priority</label>
              <select id={`rule-${rule.id}-priority`} className="input-flat min-h-[44px] rounded-md px-sm" value={entry.priority || 'low'}
                disabled={controlsDisabled || !on} onChange={(event) => onUpdate({ priority: event.target.value })}>
                {Object.entries(PRIORITY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </div>
          )}
          {changed && editable && (
            <button type="button" onClick={onReset} className="btn-secondary inline-flex min-h-[44px] items-center gap-xs rounded-md px-sm text-body-sm">
              <RotateCcw className="h-4 w-4" aria-hidden="true" />Use preset value
            </button>
          )}
        </div>
      )}
    </li>
  );
}

/**
 * Organization timetable rules (FR-TIMETABLE-RULES-001), compact by default.
 * The summary shows the preset and the organization's changes; "Review rules"
 * pages through one rule group at a time. Every role sees the rules generation
 * will use; only the server can grant editing (Org Admin).
 *
 * `onStatusChange({ blocker })` tells the wizard whether Next may continue.
 */
export default function TimetableRulesPanel({ onStatusChange }) {
  const [catalog, setCatalog] = useState(null);
  const [editable, setEditable] = useState(false);
  const [hasSavedProfile, setHasSavedProfile] = useState(true);
  const [saved, setSaved] = useState(null);
  const [draft, setDraft] = useState(null);
  const [groupIndex, setGroupIndex] = useState(null);
  const [status, setStatus] = useState({ loading: true, saving: false, error: '', notice: '' });

  useEffect(() => {
    let active = true;
    Promise.all([managementApi.timetableRuleCatalog(), managementApi.timetableRuleProfile()])
      .then(([loadedCatalog, loadedProfile]) => {
        if (!active) return;
        const initial = draftFromProfile(loadedCatalog, loadedProfile.profile);
        setCatalog(loadedCatalog);
        setEditable(Boolean(loadedProfile.editable));
        setHasSavedProfile(Boolean(loadedProfile.profile));
        setSaved(initial);
        setDraft(initial);
        setStatus({ loading: false, saving: false, error: '', notice: '' });
      })
      .catch((cause) => active && setStatus({ loading: false, saving: false, error: cause.message, notice: '' }));
    return () => { active = false; };
  }, []);

  const values = useMemo(() => (catalog && draft ? effectiveRules(catalog, draft.presetId, draft.changes) : {}), [catalog, draft]);
  const dirty = Boolean(draft) && !sameDraft(draft, saved);
  const blocker = !editable || status.loading ? ''
    : !hasSavedProfile ? 'Save the timetable rules once to continue (press "Confirm and save rules").'
      : dirty ? 'Save or discard your rule changes to continue.' : '';
  useEffect(() => { onStatusChange?.({ blocker }); }, [blocker]);

  if (status.loading) return <p role="status" className="text-body-sm">Loading timetable rules…</p>;
  if (!catalog || !draft) return <StatusBanner type="error" message={status.error || 'Timetable rules could not be loaded.'} />;

  const preset = catalog.presets.find((item) => item.id === draft.presetId);
  const presetRules = presetValues(catalog, draft.presetId);
  const changes = changeCount(draft.changes);
  const groups = RULE_GROUPS.filter(([group]) => catalog.rules.some((rule) => rule.group === group));
  const setChanges = (next) => setDraft((current) => ({ ...current, changes: next }));
  const changedRules = catalog.rules.filter((rule) => draft.changes[rule.id] && presetRules[rule.id]);
  const lockedCount = catalog.rules.filter((rule) => rule.locked).length;

  const save = async () => {
    setStatus((current) => ({ ...current, saving: true, error: '', notice: '' }));
    try {
      const response = await managementApi.saveTimetableRuleProfile(toProfile(catalog, draft.presetId, draft.changes));
      const next = draftFromProfile(catalog, response.profile);
      setSaved(next);
      setDraft(next);
      setHasSavedProfile(true);
      setStatus({ loading: false, saving: false, error: '', notice: 'Timetable rules saved. The next generation uses them.' });
    } catch (cause) {
      setStatus({ loading: false, saving: false, error: cause.message, notice: '' });
    }
  };

  const describe = (rule) => {
    const entry = values[rule.id];
    if (entry.mode === 'off') return 'Off';
    const params = Object.entries(rule.params || {}).map(([name, spec]) => `${entry.params[name]} ${spec.unit}`);
    return [...params, rule.priority ? `${PRIORITY_LABELS[entry.priority] || entry.priority} priority` : ''].filter(Boolean).join(', ') || 'On';
  };

  const reviewing = groupIndex !== null;
  const [group, groupLabel] = reviewing ? groups[groupIndex] : [];
  const groupRules = reviewing ? catalog.rules.filter((rule) => rule.group === group) : [];

  return (
    <section className="space-y-md" aria-labelledby="timetable-rules-title">
      <h3 id="timetable-rules-title" className="sr-only">Timetable rules</h3>
      {editable && !hasSavedProfile && (
        <p className="rounded-md border-l-2 border-primary bg-primary-soft px-md py-sm text-body-sm" role="note">
          Review these rules once before your first timetable. Choose the preset closest to your institution, change only what differs, then save.
        </p>
      )}
      {!editable && <p className="text-body-sm text-on-surface-muted">Only the organization administrator can change these rules.</p>}

      {!reviewing && (
        <div className="space-y-md">
          <div className="grid gap-sm sm:grid-cols-[minmax(0,320px)_1fr] sm:items-end">
            <div className="space-y-xs">
              <label htmlFor="timetable-rule-preset" className="block text-label-md">Starting preset</label>
              <select id="timetable-rule-preset" className="input-flat min-h-[44px] w-full rounded-md px-md" value={draft.presetId} disabled={!editable}
                onChange={(event) => setDraft((current) => ({ presetId: event.target.value, changes: switchPreset(catalog, current.presetId, event.target.value, current.changes) }))}>
                {catalog.presets.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
              </select>
            </div>
            <p className="text-caption text-on-surface-muted">{preset?.description}</p>
          </div>
          <div className="rounded-md border border-border-subtle p-md">
            <p className="text-body-sm font-semibold">{changes ? `${changes} change${changes === 1 ? '' : 's'} from the ${preset?.title || ''} preset` : `Using the ${preset?.title || ''} preset unchanged`}</p>
            {changedRules.length > 0 && (
              <ul className="mt-xs space-y-xs text-body-sm">
                {changedRules.map((rule) => <li key={rule.id}><span className="font-medium">{rule.title}:</span> <span className="text-on-surface-muted">{describe(rule)}</span></li>)}
              </ul>
            )}
            <p className="mt-xs text-caption text-on-surface-muted">{catalog.rules.length} rules in {groups.length} groups · {lockedCount} always apply.</p>
          </div>
          <button type="button" onClick={() => setGroupIndex(0)} className="btn-secondary inline-flex min-h-[44px] items-center gap-xs rounded-md px-md">
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />Review rules group by group
          </button>
        </div>
      )}

      {reviewing && (
        <div className="space-y-sm">
          <div className="flex flex-wrap items-center justify-between gap-sm">
            <p className="text-label-md font-semibold" aria-live="polite">{groupLabel} · group {groupIndex + 1} of {groups.length}</p>
            <button type="button" onClick={() => setGroupIndex(null)} className="min-h-[44px] rounded-md px-sm text-body-sm font-semibold text-primary underline">Back to summary</button>
          </div>
          <ul className="rounded-md border border-border-subtle px-md">
            {groupRules.map((rule) => (
              <RuleRow key={rule.id} rule={rule} entry={values[rule.id]} editable={editable}
                changed={Boolean(draft.changes[rule.id]) && Boolean(presetRules[rule.id])}
                onUpdate={(patch) => setChanges(updateRule(catalog, draft.presetId, draft.changes, rule.id, patch))}
                onReset={() => setChanges(resetRule(draft.changes, rule.id))} />
            ))}
          </ul>
          <div className="flex flex-wrap gap-sm">
            <button type="button" onClick={() => setGroupIndex(groupIndex - 1)} disabled={groupIndex === 0}
              className="btn-secondary inline-flex min-h-[44px] items-center gap-xs rounded-md px-md disabled:opacity-50">
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />Previous group
            </button>
            {groupIndex < groups.length - 1
              ? <button type="button" onClick={() => setGroupIndex(groupIndex + 1)} className="btn-secondary inline-flex min-h-[44px] items-center gap-xs rounded-md px-md">Next group: {groups[groupIndex + 1][1]}<ChevronRight className="h-4 w-4" aria-hidden="true" /></button>
              : <button type="button" onClick={() => setGroupIndex(null)} className="btn-secondary inline-flex min-h-[44px] items-center gap-xs rounded-md px-md">Done reviewing<Check className="h-4 w-4" aria-hidden="true" /></button>}
          </div>
        </div>
      )}

      {status.error && <StatusBanner type="error" message={status.error} onDismiss={() => setStatus((current) => ({ ...current, error: '' }))} />}
      {status.notice && <StatusBanner type="success" message={status.notice} onDismiss={() => setStatus((current) => ({ ...current, notice: '' }))} />}
      {editable && (
        <div className="flex flex-wrap items-center gap-sm rounded-md bg-surface-base p-sm">
          <button type="button" onClick={save} disabled={status.saving || (!dirty && hasSavedProfile)}
            className="btn-primary min-h-[44px] rounded-md px-lg disabled:opacity-50">
            {status.saving ? 'Saving…' : hasSavedProfile ? 'Save rules' : 'Confirm and save rules'}
          </button>
          <button type="button" onClick={() => setDraft(saved)} disabled={!dirty || status.saving}
            className="btn-secondary min-h-[44px] rounded-md px-md disabled:opacity-50">Discard changes</button>
          <button type="button" onClick={() => setChanges({})} disabled={!changes || status.saving}
            className="btn-secondary min-h-[44px] rounded-md px-md disabled:opacity-50">Reset all to preset</button>
          <span role="status" className="text-caption text-on-surface-muted">{dirty ? 'Unsaved changes' : hasSavedProfile ? 'All changes saved' : 'Not saved yet'}</span>
        </div>
      )}
    </section>
  );
}
