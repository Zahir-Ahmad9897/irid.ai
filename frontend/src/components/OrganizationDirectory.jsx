import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Building2, Download, PauseCircle, Search, Trash2 } from 'lucide-react';
import { Modal } from './ui.jsx';
import StatusBanner from './StatusBanner.jsx';
import { managementApi } from '../management-api.js';
import { DEFAULT_PREVIEW_COUNT, LOAD_MORE_COUNT } from '../lib/latestItems.js';
import { deletionAvailableFrom } from '../lib/organizationOffboarding.js';

export default function OrganizationDirectory({ refreshKey = 0 }) {
  const [query, setQuery] = useState('');
  const [state, setState] = useState({ loading: true, error: '', organizations: [] });
  const [visibleCount, setVisibleCount] = useState(DEFAULT_PREVIEW_COUNT);
  const [total, setTotal] = useState(0);
  const pageCache = useRef({ query: '', pages: new Map() });
  const loadSequence = useRef(0);
  const [selected, setSelected] = useState(null);
  const [suspending, setSuspending] = useState(false);
  const [suspensionInput, setSuspensionInput] = useState({ reason: '', confirmation: '' });
  const [updatingModule, setUpdatingModule] = useState('');
  // FR-TENANT-OFFBOARD-001: export and permanent deletion of a suspended organization.
  const [offboarding, setOffboarding] = useState(null); // { organization, action: 'export' | 'purge' }
  const [offboardingInput, setOffboardingInput] = useState({ reason: '', confirmation: '' });
  const [offboardingBusy, setOffboardingBusy] = useState(false);
  const [notice, setNotice] = useState('');

  const load = useCallback(async (search = '') => {
    const sequence = ++loadSequence.current;
    setState((current) => ({ ...current, loading: true, error: '' }));
    try {
      if (pageCache.current.query !== search) pageCache.current = { query: search, pages: new Map() };
      const cache = pageCache.current.pages;
      const pages = await Promise.all(Array.from({ length: Math.ceil(visibleCount / LOAD_MORE_COUNT) }, async (_, index) => {
        const page = index + 1;
        if (cache.has(page)) return cache.get(page);
        const data = await managementApi.listOrganizations(search, page, LOAD_MORE_COUNT);
        cache.set(page, data);
        return data;
      }));
      if (sequence === loadSequence.current) {
        setState({ loading: false, error: '', organizations: pages.flatMap((data) => data.organizations || []) });
        setTotal(pages[0]?.total || 0);
      }
    } catch (error) {
      if (sequence === loadSequence.current) setState({ loading: false, error: error.message, organizations: [] });
    }
  }, [visibleCount]);

  useEffect(() => {
    const timer = window.setTimeout(() => load(query.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [query, refreshKey, load]);

  const openSuspension = (organization) => {
    setSelected(organization);
    setSuspensionInput({ reason: '', confirmation: '' });
  };

  const suspend = async () => {
    if (!selected) return;
    setSuspending(true);
    try {
      await managementApi.suspendOrganization(selected.id, suspensionInput);
      pageCache.current.pages.clear();
      setSelected(null);
      setSuspensionInput({ reason: '', confirmation: '' });
      await load(query.trim());
    } catch (error) {
      setState((current) => ({ ...current, error: error.message }));
    } finally {
      setSuspending(false);
    }
  };

  const openOffboarding = (organization, action) => {
    setOffboarding({ organization, action });
    setOffboardingInput({ reason: '', confirmation: '' });
    setNotice('');
  };

  const runOffboarding = async () => {
    if (!offboarding) return;
    const { organization, action } = offboarding;
    setOffboardingBusy(true);
    try {
      if (action === 'export') {
        const blob = await managementApi.exportOrganization(organization.id, offboardingInput.reason.trim());
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `${organization.slug || organization.id}-export.json`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
        setNotice(`${organization.name}: data exported. Keep the file somewhere secure; it contains personal data.`);
      } else {
        const result = await managementApi.purgeOrganization(organization.id, { reason: offboardingInput.reason.trim(), confirmation: offboardingInput.confirmation.trim() });
        setNotice(`${organization.name} was permanently deleted: ${result.rowsDeleted} records, ${result.faceVectorsDeleted} stored faces and ${result.usersDeleted} login accounts.`);
        pageCache.current.pages.clear();
        await load(query.trim());
      }
      setOffboarding(null);
    } catch (error) {
      setState((current) => ({ ...current, error: error.message }));
      setOffboarding(null);
    } finally {
      setOffboardingBusy(false);
    }
  };

  const toggleModule = async (organization, moduleKey, currentStatus) => {
    const operation = `${organization.id}:${moduleKey}`;
    setUpdatingModule(operation);
    try {
      await managementApi.setEntitlement(organization.id, moduleKey, currentStatus === 'active' ? 'suspended' : 'active');
      pageCache.current.pages.clear();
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
        <p className="text-body-sm text-on-surface-muted mt-xs">The newest three organizations appear first. Use See more for older records.</p></div>
      <div className="w-full sm:max-w-xs"><label htmlFor="organization-search" className="block text-label-md text-on-surface mb-xs">Search by name or email</label>
        <div className="relative"><Search className="absolute left-sm top-1/2 -translate-y-1/2 w-4 h-4 text-on-surface-muted" aria-hidden="true" />
          <input id="organization-search" type="search" value={query} onChange={(event) => { setQuery(event.target.value); setVisibleCount(DEFAULT_PREVIEW_COUNT); }}
            className="w-full min-h-[44px] pl-xl pr-md py-sm rounded-md input-flat text-body-md" placeholder="Organization or administrator" /></div></div>
    </div>
    {state.error && <div className="p-md"><StatusBanner type="error" message={state.error} /></div>}
    {notice && <div className="p-md"><StatusBanner type="success" message={notice} /></div>}
    {state.loading ? <p role="status" className="p-lg text-body-sm text-on-surface-muted">Loading organizations…</p>
      : state.organizations.length === 0 ? <div className="p-xl text-center"><Building2 className="w-7 h-7 mx-auto text-on-surface-muted" aria-hidden="true" />
        <h3 className="text-label-md text-on-surface mt-sm">{query ? 'No matching organizations' : 'No organizations added'}</h3>
        <p className="text-body-sm text-on-surface-muted mt-xs">{query ? 'Try a different organization or administrator name.' : 'Use the form below to provision the first organization administrator.'}</p></div>
      : <div className="overflow-x-auto"><table className="w-full text-left"><thead><tr className="border-b border-border-subtle text-label-md text-on-surface-muted">
        <th scope="col" className="px-lg py-sm">Organization</th><th scope="col" className="px-lg py-sm">Organization admin</th><th scope="col" className="px-lg py-sm">Modules</th><th scope="col" className="px-lg py-sm text-right">Action</th></tr></thead>
        <tbody>{state.organizations.slice(0, visibleCount).map((organization) => <tr key={organization.id} className="border-b border-border-subtle last:border-0">
          <td className="px-lg py-md"><p className="text-body-sm font-semibold text-on-surface">{organization.name}</p><p className="text-caption text-on-surface-muted">{organization.slug}</p></td>
          <td className="px-lg py-md"><p className="text-body-sm text-on-surface">{organization.administratorName || 'Not assigned'}</p><p className="text-caption text-on-surface-muted">{organization.administratorEmail || 'No administrator email'}</p></td>
          <td className="px-lg py-md"><div className="flex flex-wrap gap-xs">
            {[['security', 'Alpha · Security', organization.securityStatus], ['attendance_beta', 'Attendance', organization.attendanceStatus], ['assessments', 'Assessments', organization.assessmentsStatus], ['obe', 'OBE', organization.obeStatus], ['timetable', 'Timetable', organization.timetableStatus]].map(([key, label, status]) => {
              const busy = updatingModule === `${organization.id}:${key}`;
              return <button key={key} type="button" disabled={busy} onClick={() => toggleModule(organization, key, status)} aria-pressed={status === 'active'}
                className={`min-h-[36px] px-sm rounded-md text-caption font-semibold border ${status === 'active' ? 'bg-status-success-bg text-status-success border-status-success-border' : 'bg-surface-base text-on-surface-muted border-border-subtle'} disabled:opacity-50`}>
                {busy ? 'Updating…' : `${label}: ${status === 'active' ? 'Active' : 'Off'}`}</button>;
            })}</div></td>
          <td className="px-lg py-md text-right">{organization.lifecycleStatus === 'rejected'
            ? <span className="inline-flex min-h-[36px] items-center px-sm rounded-md text-caption font-semibold bg-status-error-bg text-status-error border border-status-error-border">Rejected</span>
            : organization.lifecycleStatus === 'suspended'
            ? <div className="flex flex-col items-end gap-xs">
                <span className="inline-flex min-h-[36px] items-center px-sm rounded-md text-caption font-semibold bg-status-warning-bg text-status-warning border border-status-warning-border">Suspended</span>
                <div className="flex flex-wrap justify-end gap-xs">
                  <button type="button" onClick={() => openOffboarding(organization, 'export')} className="inline-flex min-h-[44px] items-center gap-xs px-md rounded-lg text-body-sm font-medium text-on-surface hover:bg-surface-base" aria-label={`Export data of ${organization.name}`}>
                    <Download className="w-4 h-4" aria-hidden="true" />Export data</button>
                  {deletionAvailableFrom(organization.lifecycleChangedAt)
                    ? <span className="inline-flex min-h-[44px] items-center text-caption text-on-surface-muted">Deletion available from {deletionAvailableFrom(organization.lifecycleChangedAt)}</span>
                    : <button type="button" onClick={() => openOffboarding(organization, 'purge')} className="inline-flex min-h-[44px] items-center gap-xs px-md rounded-lg text-body-sm font-medium text-status-error hover:bg-status-error-bg" aria-label={`Delete ${organization.name} permanently`}>
                        <Trash2 className="w-4 h-4" aria-hidden="true" />Delete permanently</button>}
                </div>
              </div>
            : <button type="button" onClick={() => openSuspension(organization)}
                className="inline-flex min-h-[44px] items-center gap-xs px-md rounded-lg text-body-sm font-medium text-status-warning hover:bg-status-warning-bg" aria-label={`Suspend ${organization.name}`}>
                <PauseCircle className="w-4 h-4" aria-hidden="true" />Suspend</button>}</td></tr>)}</tbody></table></div>}
    {visibleCount < total && <div className="flex justify-center border-t border-border-subtle p-md"><button type="button" onClick={() => setVisibleCount((count) => count + LOAD_MORE_COUNT)} className="btn-secondary min-h-[44px] rounded-md px-lg">See more organizations ({Math.min(LOAD_MORE_COUNT, total - visibleCount)} of {total - visibleCount} remaining)</button></div>}
    <Modal
      open={!!selected}
      onClose={() => !suspending && setSelected(null)}
      title="Suspend organization?"
      footer={<>
        <button type="button" onClick={() => setSelected(null)} disabled={suspending}
          className="min-w-[110px] min-h-[44px] px-6 py-sm rounded-lg text-body-sm font-medium border border-border-subtle">Cancel</button>
        <button type="button" onClick={suspend} disabled={suspending || suspensionInput.reason.trim().length < 10 || suspensionInput.confirmation.trim() !== selected?.name}
          className="min-w-[150px] min-h-[44px] px-6 py-sm rounded-lg text-body-sm font-semibold bg-status-warning text-white disabled:opacity-50">
          {suspending ? 'Suspending…' : 'Suspend organization'}
        </button>
      </>}
    >
      <div className="space-y-md">
        <p className="text-body-sm text-on-surface-variant">Access and active modules will be stopped immediately. Records and audit evidence will be preserved for recovery.</p>
        <div><label htmlFor="suspension-reason" className="block text-label-md text-on-surface mb-xs">Reason</label>
          <textarea id="suspension-reason" rows="3" maxLength="500" value={suspensionInput.reason}
            onChange={(event) => setSuspensionInput((current) => ({ ...current, reason: event.target.value }))}
            className="w-full p-sm rounded-md input-flat" placeholder="Explain why access must be suspended" /></div>
        <div><label htmlFor="suspension-confirmation" className="block text-label-md text-on-surface mb-xs">Type <strong>{selected?.name}</strong> to confirm</label>
          <input id="suspension-confirmation" value={suspensionInput.confirmation}
            onChange={(event) => setSuspensionInput((current) => ({ ...current, confirmation: event.target.value }))}
            className="w-full min-h-[44px] px-md rounded-md input-flat" autoComplete="off" /></div>
      </div>
    </Modal>
    <Modal
      open={!!offboarding}
      onClose={() => !offboardingBusy && setOffboarding(null)}
      title={offboarding?.action === 'purge' ? 'Delete organization permanently?' : 'Export organization data'}
      footer={<>
        <button type="button" onClick={() => setOffboarding(null)} disabled={offboardingBusy}
          className="min-w-[110px] min-h-[44px] px-6 py-sm rounded-lg text-body-sm font-medium border border-border-subtle">Cancel</button>
        <button type="button" onClick={runOffboarding}
          disabled={offboardingBusy || offboardingInput.reason.trim().length < 10 || (offboarding?.action === 'purge' && offboardingInput.confirmation.trim() !== offboarding?.organization.name)}
          className={`min-w-[150px] min-h-[44px] px-6 py-sm rounded-lg text-body-sm font-semibold text-white disabled:opacity-50 ${offboarding?.action === 'purge' ? 'bg-status-error' : 'bg-primary'}`}>
          {offboardingBusy ? (offboarding?.action === 'purge' ? 'Deleting…' : 'Exporting…') : (offboarding?.action === 'purge' ? 'Delete permanently' : 'Download export')}
        </button>
      </>}
    >
      <div className="space-y-md">
        {offboarding?.action === 'purge'
          ? <StatusBanner type="error" message={`This permanently deletes every record, stored face and login account of ${offboarding?.organization.name}. It cannot be undone. An export made after the suspension is required.`} />
          : <p className="text-body-sm text-on-surface-variant">Downloads all records of {offboarding?.organization.name} as one JSON file. Face data, passwords and secrets are never included. The export is recorded in the platform audit.</p>}
        <div><label htmlFor="offboarding-reason" className="block text-label-md text-on-surface mb-xs">Reason (at least 10 characters)</label>
          <textarea id="offboarding-reason" rows="3" maxLength="500" value={offboardingInput.reason}
            onChange={(event) => setOffboardingInput((current) => ({ ...current, reason: event.target.value }))}
            className="w-full p-sm rounded-md input-flat" placeholder={offboarding?.action === 'purge' ? 'For example: contract ended and the university asked for deletion' : 'For example: data handover before the contract ends'} /></div>
        {offboarding?.action === 'purge' && <div><label htmlFor="offboarding-confirmation" className="block text-label-md text-on-surface mb-xs">Type <strong>{offboarding?.organization.name}</strong> to confirm</label>
          <input id="offboarding-confirmation" value={offboardingInput.confirmation}
            onChange={(event) => setOffboardingInput((current) => ({ ...current, confirmation: event.target.value }))}
            className="w-full min-h-[44px] px-md rounded-md input-flat" autoComplete="off" /></div>}
      </div>
    </Modal>
  </section>;
}
