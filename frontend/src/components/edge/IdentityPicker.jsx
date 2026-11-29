import React, { useEffect, useId, useState } from 'react';
import { Field, Select } from '../ledger.jsx';
import { managementApi } from '../../management-api.js';

/**
 * Radio-list picker over the Identity directory API (department-enrollments),
 * scoped server-side to the operator's departments. Only people with an
 * active biometric enrollment and a managed profile can be assigned, because
 * the backend resolves the reassigned person through their enrollment record.
 */
export default function IdentityPicker({ value, onChange }) {
  const [query, setQuery] = useState('');
  const [type, setType] = useState('student');
  const [state, setState] = useState({ loading: true, error: '', people: [] });
  const groupId = useId();

  useEffect(() => {
    let active = true;
    setState((current) => ({ ...current, loading: true, error: '' }));
    const timer = setTimeout(async () => {
      try {
        const data = await managementApi.listDepartmentEnrollments(query.trim(), type, 1, 20);
        const people = (data.enrollments || []).filter((person) => person.managedProfile && person.biometricEnrolled && !person.archivedAt);
        if (active) setState({ loading: false, error: '', people });
      } catch (error) {
        if (active) setState({ loading: false, error: error.message || 'Identities could not be loaded.', people: [] });
      }
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [query, type]);

  return (
    <div className="space-y-sm">
      <div className="grid gap-sm sm:grid-cols-[1fr_10rem]">
        <Field label="Search enrolled identities" type="search" value={query} placeholder="Name or registration number"
          onChange={(event) => setQuery(event.target.value)} autoComplete="off" />
        <Select label="Directory" value={type} onChange={(event) => setType(event.target.value)}>
          <option value="student">Students</option>
          <option value="faculty">Faculty</option>
        </Select>
      </div>
      <fieldset aria-describedby={`${groupId}-state`} className="min-w-0">
        <legend className="text-body-sm font-semibold text-on-surface">Assign to</legend>
        <p id={`${groupId}-state`} role="status" className="text-caption text-on-surface-muted">
          {state.loading ? 'Searching identities…' : state.error ? '' : `${state.people.length} enrolled identit${state.people.length === 1 ? 'y' : 'ies'} shown.`}
        </p>
        {state.error && <p role="alert" className="text-body-sm text-status-error">{state.error}</p>}
        {!state.loading && !state.error && !state.people.length && (
          <p className="text-body-sm text-on-surface-variant">No enrolled identity matches this search.</p>
        )}
        <ul className="mt-xs max-h-64 overflow-y-auto divide-y divide-border-subtle rounded-md border border-border-subtle">
          {state.people.map((person) => (
            <li key={person.id}>
              <label className="flex min-h-[44px] cursor-pointer items-start gap-sm px-sm py-sm hover:bg-surface-hover">
                <input type="radio" name={`${groupId}-identity`} value={person.id} checked={value?.id === person.id}
                  onChange={() => onChange({ id: person.id, name: person.name })}
                  className="mt-1 h-[1.1rem] w-[1.1rem] shrink-0 accent-[var(--accent-primary)]" />
                <span className="min-w-0">
                  <span className="block font-semibold text-on-surface [overflow-wrap:anywhere]">{person.name}</span>
                  <span className="block text-caption text-on-surface-muted">
                    {[person.registrationNumber, person.departmentName].filter(Boolean).join(' · ') || 'No registration number'}
                  </span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
    </div>
  );
}
