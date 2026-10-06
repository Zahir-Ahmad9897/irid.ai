import React, { useCallback, useEffect, useState } from 'react';
import { ArchiveRestore, Building2, ShieldAlert, Trash2, UserCog } from 'lucide-react';
import StatusBanner from './StatusBanner.jsx';
import { managementApi } from '../management-api.js';
import CredentialPasswordField from './CredentialPasswordField.jsx';
import LatestItems from './LatestItems.jsx';

const input = 'w-full min-h-[44px] px-md py-sm rounded-md input-flat text-body-md';

export default function OrganizationDepartmentDirectory({ refreshKey = 0 }) {
  const [data, setData] = useState([]);
  const [requests, setRequests] = useState([]);
  const [target, setTarget] = useState(null);
  const [reason, setReason] = useState('');
  const [replacement, setReplacement] = useState(null);
  const [form, setForm] = useState({ name: '', email: '', password: '', reason: '' });
  const [state, setState] = useState({ loading: true, error: '', success: '', pending: false });

  const load = useCallback(async () => {
    try {
      const [departments, deletionRequests] = await Promise.all([
        managementApi.organizationDepartments(), managementApi.departmentDeletionRequests(),
      ]);
      setData(departments.departments || []);
      setRequests(deletionRequests.requests || []);
      setState((current) => ({ ...current, loading: false }));
    } catch (error) { setState({ loading: false, error: error.message, success: '', pending: false }); }
  }, []);
  useEffect(() => { load(); }, [load, refreshKey]);

  const act = async () => {
    setState((current) => ({ ...current, pending: true, error: '', success: '' }));
    try {
      if (target.kind === 'archive') await managementApi.removeDepartment(target.item.id, reason);
      if (target.kind === 'restore') await managementApi.restoreDepartment(target.item.id, reason);
      if (target.kind === 'purge') await managementApi.requestDepartmentDeletion(target.item.id, reason);
      if (target.kind === 'admin') await managementApi.removeDepartmentAdmin(target.item.administratorMemberId, reason);
      const message = target.kind === 'purge'
        ? 'Permanent-deletion request sent to every registered organization administrator.'
        : target.kind === 'restore' ? 'Department restored with its existing data and assignments.' : 'Change completed and recorded in the audit log.';
      setTarget(null); setReason('');
      setState({ loading: false, error: '', success: message, pending: false });
      await load();
    } catch (error) { setState({ loading: false, error: error.message, success: '', pending: false }); }
  };

  const review = async (request, decision) => {
    setState((current) => ({ ...current, pending: true, error: '', success: '' }));
    try {
      await managementApi.reviewDepartmentDeletion(request.id, decision, `Administrator ${decision} permanent deletion.`);
      setState({ loading: false, error: '', success: decision === 'approved' ? 'Approval recorded.' : 'Request rejected; no data will be erased.', pending: false });
      await load();
    } catch (error) { setState({ loading: false, error: error.message, success: '', pending: false }); }
  };

  const replace = async (event) => {
    event.preventDefault(); setState((current) => ({ ...current, pending: true, error: '', success: '' }));
    try {
      await managementApi.replaceDepartmentAdmin(replacement.id, { ...form, reason: form.reason || 'Organization administrator replacement' });
      setReplacement(null); setForm({ name: '', email: '', password: '', reason: '' });
      setState({ loading: false, error: '', success: 'Department administrator replaced.', pending: false }); await load();
    } catch (error) { setState({ loading: false, error: error.message, success: '', pending: false }); }
  };

  const active = data.filter((item) => !item.archivedAt);
  const archived = data.filter((item) => item.archivedAt);
  const pendingReviews = requests.filter((item) => item.status === 'pending');

  const card = (department) => <article key={department.id} className="border border-border-subtle rounded-md p-md flex flex-col gap-md sm:flex-row sm:justify-between">
    <div><strong>{department.code} — {department.name}</strong><p className="text-body-sm text-on-surface-muted">{department.administratorName ? `${department.administratorName} · ${department.administratorEmail}` : 'No department administrator'}</p>{department.deletionStatus && <p className="text-body-sm text-status-warning">Permanent deletion: {department.deletionStatus}</p>}</div>
    <div className="flex flex-wrap gap-xs">
      {!department.archivedAt && <><button type="button" aria-label={`Replace administrator for ${department.name}`} onClick={() => setReplacement(department)} className="btn-secondary min-h-[40px] px-md rounded-md inline-flex items-center gap-xs"><UserCog className="w-4 h-4" aria-hidden="true" />Replace admin</button><button type="button" aria-label={`Remove administrator from ${department.name}`} disabled={!department.administratorMemberId} title={department.administratorMemberId ? `Remove the administrator from ${department.name}` : 'No administrator is assigned to this department'} onClick={() => { setTarget({ kind: 'admin', item: department }); setReason(''); }} className="btn-secondary min-h-[40px] px-md rounded-md text-status-error disabled:cursor-not-allowed disabled:opacity-50">Remove admin</button><button type="button" aria-label={`Remove ${department.name} from the UI`} onClick={() => { setTarget({ kind: 'archive', item: department }); setReason(''); }} className="btn-secondary min-h-[40px] px-md rounded-md inline-flex items-center gap-xs"><Trash2 className="w-4 h-4" aria-hidden="true" />Remove from UI</button></>}
      {department.archivedAt && <button type="button" onClick={() => { setTarget({ kind: 'restore', item: department }); setReason(''); }} className="btn-secondary min-h-[40px] px-md rounded-md inline-flex items-center gap-xs"><ArchiveRestore className="w-4 h-4" aria-hidden="true" />Restore</button>}
      <button type="button" aria-label={`Request permanent deletion of ${department.name}`} disabled={Boolean(department.deletionStatus)} title={department.deletionStatus ? `Permanent-deletion request is ${department.deletionStatus}` : `Request permanent deletion of ${department.name}`} onClick={() => { setTarget({ kind: 'purge', item: department }); setReason(''); }} className="btn-secondary min-h-[40px] px-md rounded-md text-status-error disabled:cursor-not-allowed disabled:opacity-50">Request permanent deletion</button>
    </div>
  </article>;

  return <section className="flat-card p-lg space-y-lg" aria-labelledby="departments-title">
    <header className="flex gap-md"><Building2 className="w-5 h-5 text-primary" aria-hidden="true" /><div><h2 id="departments-title" className="text-headline-md">Departments and administrators</h2><p className="text-body-sm text-on-surface-muted">The two most recently enrolled departments are shown first. Removing from the UI is reversible and preserves records. Permanent erasure requires approval from every registered organization administrator.</p></div></header>
    {state.error && <StatusBanner type="error" message={state.error} />}{state.success && <StatusBanner type="success" message={state.success} />}
    {state.loading ? <p role="status">Loading departments…</p> : <LatestItems items={active} noun="departments" initialCount={2} revealAll className="pt-sm">{(visible) => <div className="space-y-sm">{visible.map(card)}</div>}</LatestItems>}

    {archived.length > 0 && <details className="border-t border-border-subtle pt-md"><summary className="cursor-pointer font-semibold">Removed from UI ({archived.length})</summary><p className="my-sm text-body-sm text-on-surface-muted">These departments and their data remain in the database and can be restored.</p><div className="space-y-sm">{archived.map(card)}</div></details>}

    {pendingReviews.length > 0 && <section className="border-t border-border-subtle pt-md space-y-sm" aria-labelledby="deletion-approvals-title"><h3 id="deletion-approvals-title" className="text-headline-md flex items-center gap-xs"><ShieldAlert className="w-5 h-5 text-status-warning" aria-hidden="true" />Permanent-deletion approvals</h3>{pendingReviews.map((item) => <article key={item.id} className="rounded-md border border-status-warning-border p-md"><strong>{item.departmentCode} — {item.departmentName}</strong><p className="text-body-sm">{item.reason}</p><p className="text-body-sm text-on-surface-muted">{item.approvedCount} of {item.requiredApprovals} approvals</p>{item.myDecision === 'pending' && <div className="mt-sm flex gap-sm"><button type="button" disabled={state.pending} onClick={() => review(item, 'approved')} className="btn-primary min-h-[40px] px-md rounded-md">Approve</button><button type="button" disabled={state.pending} onClick={() => review(item, 'rejected')} className="btn-secondary min-h-[40px] px-md rounded-md text-status-error">Reject</button></div>}</article>)}</section>}

    {replacement && <form onSubmit={replace} className="border-t border-border-subtle pt-md grid gap-md sm:grid-cols-2"><h3 className="sm:col-span-2 text-headline-md">Replace administrator for {replacement.name}</h3>{[['name', 'Full name', 'text'], ['email', 'Email', 'email'], ['password', 'Initial password (12+ characters)', 'password'], ['reason', 'Reason', 'text']].map(([name, label, type]) => type === 'password' ? <CredentialPasswordField key={name} id="replacement-admin-password" name={name} label={label} value={form[name]} onChange={(event) => setForm((old) => ({ ...old, [name]: event.target.value }))} /> : <label key={name} className="text-label-md space-y-xs"><span>{label}</span><input className={input} name={name} type={type} value={form[name]} onChange={(event) => setForm((old) => ({ ...old, [name]: event.target.value }))} required={name !== 'reason'} /></label>)}<div className="sm:col-span-2 flex gap-sm"><button disabled={state.pending} className="btn-primary min-h-[44px] px-lg rounded-md">Replace administrator</button><button type="button" onClick={() => setReplacement(null)} className="btn-secondary min-h-[44px] px-lg rounded-md">Cancel</button></div></form>}

    {target && <section role="alertdialog" aria-modal="true" aria-labelledby="department-action-title" className="rounded-md border border-status-error-border bg-status-error-bg p-md space-y-md"><div><h3 id="department-action-title" className="font-semibold">{target.kind === 'purge' ? 'Request permanent deletion' : target.kind === 'restore' ? 'Restore department' : target.kind === 'archive' ? 'Remove department from UI' : 'Remove department administrator'}</h3><p className="text-body-sm">{target.kind === 'purge' ? 'This requests irreversible erasure of related department data. Every registered organization administrator must approve before erasure can begin.' : target.kind === 'archive' ? 'The department will disappear from active screens. Its records and administrator assignment remain stored.' : target.kind === 'restore' ? 'The department will return to active screens with its existing records and assignments.' : 'The administrator will immediately lose department access.'}</p></div><label className="text-label-md space-y-xs"><span>Reason</span><textarea className={input} rows="3" value={reason} onChange={(event) => setReason(event.target.value)} /></label><div className="flex flex-wrap gap-sm"><button type="button" disabled={state.pending || reason.trim().length < (target.kind === 'purge' ? 10 : 5)} onClick={act} className="min-h-[44px] rounded-md bg-status-error px-lg font-semibold text-white disabled:opacity-50">Confirm</button><button type="button" onClick={() => { setTarget(null); setReason(''); }} className="btn-secondary min-h-[44px] rounded-md px-lg">Cancel</button></div></section>}
  </section>;
}
