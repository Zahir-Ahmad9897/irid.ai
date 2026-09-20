import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, Plus, ShieldAlert } from 'lucide-react';
import { managementApi } from '../management-api.js';
import { useAuth } from '../context/AuthContext.jsx';
import StatusBanner from '../components/StatusBanner.jsx';

const EMPTY = { title: '', description: '', severity: 'medium', departmentId: '', recognitionLogId: '' };
const STATUSES = ['all', 'open', 'investigating', 'resolved', 'closed'];

export default function IncidentsPage() {
  const { role } = useAuth();
  const canManage = ['org_admin', 'department_admin'].includes(role);
  const [incidents, setIncidents] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [meta, setMeta] = useState({ total: 0, totalPages: 1 });
  const [form, setForm] = useState(EMPTY);
  const [showCreate, setShowCreate] = useState(false);
  const [pending, setPending] = useState(false);
  const [banner, setBanner] = useState(null);

  const load = useCallback(async () => {
    setPending(true);
    try {
      const [data, catalog] = await Promise.all([
        managementApi.incidents(page, filter),
        canManage ? managementApi.academicCatalog().catch(() => ({ departments: [] })) : Promise.resolve({ departments: [] }),
      ]);
      setIncidents(data.incidents || []);
      setMeta({ total: data.total || 0, totalPages: data.totalPages || 1 });
      setDepartments(catalog.departments || []);
    } catch (error) {
      setBanner({ type: 'error', message: error.message });
    } finally {
      setPending(false);
    }
  }, [page, filter, canManage]);

  useEffect(() => { load(); }, [load]);

  const createIncident = async (event) => {
    event.preventDefault();
    setPending(true);
    try {
      await managementApi.createIncident({
        ...form,
        departmentId: form.departmentId || undefined,
        recognitionLogId: form.recognitionLogId || undefined,
      });
      setForm(EMPTY);
      setShowCreate(false);
      setBanner({ type: 'success', message: 'Incident created with an auditable open state.' });
      await load();
    } catch (error) {
      setBanner({ type: 'error', message: error.message });
    } finally {
      setPending(false);
    }
  };

  const transition = async (incident, status) => {
    const note = window.prompt(`Provide the review note for changing this incident to ${status}:`);
    if (!note) return;
    setPending(true);
    try {
      await managementApi.updateIncidentStatus(incident.id, { status, note });
      setBanner({ type: 'success', message: `Incident moved to ${status}.` });
      await load();
    } catch (error) {
      setBanner({ type: 'error', message: error.message });
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="max-w-6xl animate-slide-up space-y-lg">
      <header className="flex flex-wrap items-start justify-between gap-md border-b border-border-subtle pb-md">
        <div>
          <div className="flex items-center gap-sm"><ShieldAlert className="h-6 w-6 text-primary" aria-hidden="true" /><h1 className="text-headline-lg">Security incidents</h1></div>
          <p className="mt-xs text-body-sm text-on-surface-variant">Investigate, document and resolve security events within your authorized scope.</p>
        </div>
        {canManage && <button type="button" onClick={() => setShowCreate((value) => !value)} className="btn-primary inline-flex min-h-[44px] items-center gap-sm rounded-md px-md"><Plus className="h-4 w-4" aria-hidden="true" />New incident</button>}
      </header>

      {banner && <StatusBanner type={banner.type} message={banner.message} onDismiss={() => setBanner(null)} />}

      {showCreate && (
        <form onSubmit={createIncident} className="flat-card grid gap-md p-lg md:grid-cols-2">
          <div className="md:col-span-2"><label htmlFor="incident-title" className="text-label-md">Title</label><input id="incident-title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} minLength="5" maxLength="180" required className="input-flat mt-xs min-h-[44px] w-full px-md" /></div>
          <div><label htmlFor="incident-severity" className="text-label-md">Severity</label><select id="incident-severity" value={form.severity} onChange={(e) => setForm({ ...form, severity: e.target.value })} className="input-flat mt-xs min-h-[44px] w-full px-md"><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="critical">Critical</option></select></div>
          <div><label htmlFor="incident-department" className="text-label-md">Department</label><select id="incident-department" value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })} className="input-flat mt-xs min-h-[44px] w-full px-md"><option value="">Organization-wide</option>{departments.map((item) => <option key={item.id} value={item.id}>{item.code} — {item.name}</option>)}</select></div>
          <div className="md:col-span-2"><label htmlFor="incident-description" className="text-label-md">Description and evidence summary</label><textarea id="incident-description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} minLength="10" maxLength="4000" required rows="4" className="input-flat mt-xs w-full p-md" /></div>
          <div className="md:col-span-2 flex justify-end"><button disabled={pending} className="btn-primary inline-flex min-h-[44px] items-center gap-sm rounded-md px-md">{pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}Create incident</button></div>
        </form>
      )}

      <div className="flex flex-wrap items-center justify-between gap-sm">
        <label className="text-body-sm">Status <select value={filter} onChange={(e) => { setFilter(e.target.value); setPage(1); }} className="input-flat ml-sm min-h-[44px] px-md">{STATUSES.map((status) => <option key={status} value={status}>{status[0].toUpperCase() + status.slice(1)}</option>)}</select></label>
        <p className="text-caption text-on-surface-muted">{meta.total} incidents in this scope</p>
      </div>

      {pending && !incidents.length ? <p role="status" className="flat-card p-lg">Loading incidents…</p> : incidents.length ? (
        <ul className="space-y-sm">
          {incidents.map((incident) => (
            <li key={incident.id} className="flat-card p-md">
              <div className="flex flex-wrap items-start justify-between gap-md">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-sm">
                    {incident.status === 'resolved' || incident.status === 'closed' ? <CheckCircle2 className="h-5 w-5 text-status-success" aria-hidden="true" /> : <AlertTriangle className="h-5 w-5 text-status-warning" aria-hidden="true" />}
                    <h2 className="text-body-md font-semibold">{incident.title}</h2>
                    <span className="rounded-full bg-surface-hover px-sm py-1 text-caption font-semibold uppercase">{incident.severity}</span>
                    <span className="rounded-full border border-border-subtle px-sm py-1 text-caption uppercase">{incident.status}</span>
                  </div>
                  <p className="mt-sm text-body-sm text-on-surface-variant">{incident.description}</p>
                  <p className="mt-sm text-caption text-on-surface-muted">{incident.departmentName || 'Organization-wide'} · Created by {incident.createdBy || 'authorized operator'} · {new Date(incident.createdAt).toLocaleString()}</p>
                  {incident.resolution && <p className="mt-sm rounded-md bg-status-success-bg p-sm text-body-sm"><strong>Resolution:</strong> {incident.resolution}</p>}
                </div>
                {canManage && !['resolved', 'closed'].includes(incident.status) && <div className="flex gap-xs"><button type="button" onClick={() => transition(incident, 'investigating')} className="min-h-[40px] rounded-md border border-border-subtle px-sm text-body-sm hover:bg-surface-hover">Investigate</button><button type="button" onClick={() => transition(incident, 'resolved')} className="min-h-[40px] rounded-md bg-status-success px-sm text-body-sm font-semibold text-white">Resolve</button></div>}
              </div>
            </li>
          ))}
        </ul>
      ) : <div className="flat-card p-xl text-center"><CheckCircle2 className="mx-auto h-8 w-8 text-status-success" aria-hidden="true" /><p className="mt-sm text-body-md font-semibold">No incidents found</p><p className="mt-xs text-body-sm text-on-surface-muted">No incident matches this status in your authorized scope.</p></div>}

      {meta.totalPages > 1 && <div className="flex items-center justify-between"><button type="button" disabled={page === 1} onClick={() => setPage((value) => value - 1)} className="min-h-[44px] rounded-md border px-md disabled:opacity-40">Previous</button><span className="text-caption">Page {page} of {meta.totalPages}</span><button type="button" disabled={page === meta.totalPages} onClick={() => setPage((value) => value + 1)} className="min-h-[44px] rounded-md border px-md disabled:opacity-40">Next</button></div>}
    </div>
  );
}
