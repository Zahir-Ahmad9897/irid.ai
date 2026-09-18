import React, { useCallback, useEffect, useState } from 'react';
import { Building2, Search, Trash2 } from 'lucide-react';
import { ConfirmModal } from './ui.jsx';
import StatusBanner from './StatusBanner.jsx';
import { managementApi } from '../management-api.js';

export default function OrganizationDirectory({ refreshKey = 0 }) {
  const [query, setQuery] = useState('');
  const [state, setState] = useState({ loading: true, error: '', organizations: [] });
  const [selected, setSelected] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [updatingModule, setUpdatingModule] = useState('');

  const load = useCallback(async (search = '') => {
    setState((current) => ({ ...current, loading: true, error: '' }));
    try {
      const data = await managementApi.listOrganizations(search);
      setState({ loading: false, error: '', organizations: data.organizations });
    } catch (error) {
      setState({ loading: false, error: error.message, organizations: [] });
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => load(query.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [query, refreshKey, load]);

  const remove = async () => {
    if (!selected) return;
    setDeleting(true);
    try {
      await managementApi.deleteOrganization(selected.id);
      setSelected(null);
      await load(query.trim());
    } catch (error) {
      setSelected(null);
      setState((current) => ({ ...current, error: error.message }));
    } finally {
      setDeleting(false);
    }
  };

  const toggleModule = async (organization, moduleKey, currentStatus) => {
    const operation = `${organization.id}:${moduleKey}`;
    setUpdatingModule(operation);
    try {
      await managementApi.setEntitlement(organization.id, moduleKey, currentStatus === 'active' ? 'suspended' : 'active');
      await load(query.trim());
    } catch (error) {
      setState((current) => ({ ...current, error: error.message }));
    } finally {
      setUpdatingModule('');
    }
  };

  return <section className="flat-card overflow-hidden" aria-labelledby="organization-directory-title">
    <div className="p-lg border-b border-border-subtle flex flex-col gap-md sm:flex-row sm:items-end sm:justify-between">
      <div><h2 id="organization-directory-title" className="text-headline-md text-on-surface">Organizations</h2>
        <p className="text-body-sm text-on-surface-muted mt-xs">The five most recently provisioned organizations. Search returns the newest five matches.</p></div>
      <div className="w-full sm:max-w-xs"><label htmlFor="organization-search" className="block text-label-md text-on-surface mb-xs">Search by name or email</label>
        <div className="relative"><Search className="absolute left-sm top-1/2 -translate-y-1/2 w-4 h-4 text-on-surface-muted" aria-hidden="true" />
          <input id="organization-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)}
            className="w-full min-h-[44px] pl-xl pr-md py-sm rounded-md input-flat text-body-md" placeholder="Organization or administrator" /></div></div>
    </div>
    {state.error && <div className="p-md"><StatusBanner type="error" message={state.error} /></div>}
    {state.loading ? <p role="status" className="p-lg text-body-sm text-on-surface-muted">Loading organizations…</p>
      : state.organizations.length === 0 ? <div className="p-xl text-center"><Building2 className="w-7 h-7 mx-auto text-on-surface-muted" aria-hidden="true" />
        <h3 className="text-label-md text-on-surface mt-sm">{query ? 'No matching organizations' : 'No organizations added'}</h3>
        <p className="text-body-sm text-on-surface-muted mt-xs">{query ? 'Try a different organization or administrator name.' : 'Use the form below to provision the first organization administrator.'}</p></div>
      : <div className="overflow-x-auto"><table className="w-full text-left"><thead><tr className="border-b border-border-subtle text-label-md text-on-surface-muted">
        <th scope="col" className="px-lg py-sm">Organization</th><th scope="col" className="px-lg py-sm">Organization admin</th><th scope="col" className="px-lg py-sm">Modules</th><th scope="col" className="px-lg py-sm text-right">Action</th></tr></thead>
        <tbody>{state.organizations.map((organization) => <tr key={organization.id} className="border-b border-border-subtle last:border-0">
          <td className="px-lg py-md"><p className="text-body-sm font-semibold text-on-surface">{organization.name}</p><p className="text-caption text-on-surface-muted">{organization.slug}</p></td>
          <td className="px-lg py-md"><p className="text-body-sm text-on-surface">{organization.administratorName || 'Not assigned'}</p><p className="text-caption text-on-surface-muted">{organization.administratorEmail || 'No administrator email'}</p></td>
          <td className="px-lg py-md"><div className="flex flex-wrap gap-xs">
            {[['security', 'Alpha · Security', organization.securityStatus], ['attendance_beta', 'Attendance', organization.attendanceStatus], ['assessments', 'Assessments', organization.assessmentsStatus], ['obe', 'OBE', organization.obeStatus]].map(([key, label, status]) => {
              const busy = updatingModule === `${organization.id}:${key}`;
              return <button key={key} type="button" disabled={busy} onClick={() => toggleModule(organization, key, status)} aria-pressed={status === 'active'}
                className={`min-h-[36px] px-sm rounded-md text-caption font-semibold border ${status === 'active' ? 'bg-status-success-bg text-status-success border-status-success-border' : 'bg-surface-base text-on-surface-muted border-border-subtle'} disabled:opacity-50`}>
                {busy ? 'Updating…' : `${label}: ${status === 'active' ? 'Active' : 'Off'}`}</button>;
            })}</div></td>
          <td className="px-lg py-md text-right"><button type="button" onClick={() => setSelected(organization)}
            className="inline-flex min-h-[44px] items-center gap-xs px-md rounded-lg text-body-sm font-medium text-status-error hover:bg-status-error-bg" aria-label={`Delete ${organization.name}`}>
            <Trash2 className="w-4 h-4" aria-hidden="true" />Delete</button></td></tr>)}</tbody></table></div>}
    <ConfirmModal open={!!selected} onClose={() => !deleting && setSelected(null)} onConfirm={remove} busy={deleting}
      title="Delete organization?" confirmLabel="Delete organization"
      message={selected ? `${selected.name}, its administrator access, departments, and tenant records will be permanently deleted. This cannot be undone.` : ''} />
  </section>;
}
