import React, { useEffect, useMemo, useState } from 'react';
import StatusBanner from './StatusBanner.jsx';
import { managementApi } from '../management-api.js';

export default function ResourceSharingPanel() {
  const [data, setData] = useState({ departments: [], rooms: [], requests: [], managedDepartmentIds: [] });
  const [draft, setDraft] = useState({ requestingDepartmentId: '', owningDepartmentId: '', roomId: '' });
  const [status, setStatus] = useState({ loading: true, pending: false, error: '', success: '' });
  const load = async () => {
    try {
      const result = await managementApi.resourceSharing();
      setData(result);
      setDraft((current) => ({ ...current, requestingDepartmentId: current.requestingDepartmentId || result.managedDepartmentIds?.[0] || '' }));
      setStatus((current) => ({ ...current, loading: false, error: '' }));
    } catch (error) { setStatus({ loading: false, pending: false, error: error.message, success: '' }); }
  };
  useEffect(() => { load(); }, []);
  const ownerDepartments = useMemo(() => data.departments.filter((department) => department.id !== draft.requestingDepartmentId), [data.departments, draft.requestingDepartmentId]);
  const rooms = useMemo(() => data.rooms.filter((room) => room.departmentId === draft.owningDepartmentId), [data.rooms, draft.owningDepartmentId]);
  const incoming = data.requests.filter((item) => data.managedDepartmentIds?.includes(item.owningDepartmentId) && item.status === 'pending');
  const outgoing = data.requests.filter((item) => data.managedDepartmentIds?.includes(item.requestingDepartmentId));
  const submit = async (event) => {
    event.preventDefault(); setStatus({ loading: false, pending: true, error: '', success: '' });
    try { await managementApi.requestSchedulingResource({ requestingDepartmentId: draft.requestingDepartmentId, roomId: draft.roomId }); await load(); setDraft((current) => ({ ...current, roomId: '' })); setStatus({ loading: false, pending: false, error: '', success: 'Room or lab request submitted for approval.' }); }
    catch (error) { setStatus({ loading: false, pending: false, error: error.message, success: '' }); }
  };
  const review = async (id, decision) => {
    setStatus({ loading: false, pending: true, error: '', success: '' });
    try { await managementApi.reviewSchedulingResource(id, { decision }); await load(); setStatus({ loading: false, pending: false, error: '', success: `Request ${decision}. ${decision === 'approved' ? 'The resource is now available to timetable generation.' : ''}` }); }
    catch (error) { setStatus({ loading: false, pending: false, error: error.message, success: '' }); }
  };
  if (status.loading) return <p role="status" className="text-body-sm text-on-surface-muted">Loading resource requests…</p>;
  return <section className="space-y-lg" aria-labelledby="resource-sharing-title">
    <div><h3 id="resource-sharing-title" className="text-label-lg">Borrow rooms and labs</h3><p className="text-body-sm text-on-surface-muted">Select another department, choose one of its rooms or labs, and submit a request. Only approved resources enter timetable generation.</p></div>
    {status.error && <StatusBanner type="error" message={status.error} />}{status.success && <StatusBanner type="success" message={status.success} />}
    <form onSubmit={submit} className="grid gap-md rounded-lg border border-border-subtle p-md sm:grid-cols-3">
      <label className="space-y-xs text-label-md"><span>Your department</span><select className="input-flat min-h-[44px] w-full rounded-md px-md" value={draft.requestingDepartmentId} onChange={(event) => setDraft({ requestingDepartmentId: event.target.value, owningDepartmentId: '', roomId: '' })}>{data.departments.filter((department) => data.managedDepartmentIds?.includes(department.id)).map((department) => <option key={department.id} value={department.id}>{department.code} — {department.name}</option>)}</select></label>
      <label className="space-y-xs text-label-md"><span>Resource department</span><select required className="input-flat min-h-[44px] w-full rounded-md px-md" value={draft.owningDepartmentId} onChange={(event) => setDraft((current) => ({ ...current, owningDepartmentId: event.target.value, roomId: '' }))}><option value="">Select department…</option>{ownerDepartments.map((department) => <option key={department.id} value={department.id}>{department.code} — {department.name}</option>)}</select></label>
      <label className="space-y-xs text-label-md"><span>Room or lab</span><select required className="input-flat min-h-[44px] w-full rounded-md px-md" value={draft.roomId} onChange={(event) => setDraft((current) => ({ ...current, roomId: event.target.value }))}><option value="">Select resource…</option>{rooms.map((room) => <option key={room.id} value={room.id}>{room.code} — {room.name} · {room.roomType}</option>)}</select></label>
      <button disabled={status.pending || !draft.requestingDepartmentId || !draft.roomId} className="btn-primary min-h-[44px] rounded-md px-lg sm:col-span-3 sm:justify-self-start">{status.pending ? 'Submitting…' : 'Submit resource request'}</button>
    </form>
    <section className="space-y-sm"><h4 className="font-semibold">Requests awaiting your decision</h4>{incoming.length ? incoming.map((item) => <article key={item.id} className="flex flex-wrap items-center justify-between gap-md rounded-md border border-status-warning-border bg-status-warning-bg p-md"><div><p className="font-semibold">{item.roomCode} — {item.roomName} · {item.roomType}</p><p className="text-body-sm">Requested by {item.requestingDepartmentCode} — {item.requestingDepartmentName}</p></div><div className="flex gap-sm"><button type="button" disabled={status.pending} onClick={() => review(item.id, 'approved')} className="btn-primary min-h-[40px] rounded-md px-md">Approve</button><button type="button" disabled={status.pending} onClick={() => review(item.id, 'rejected')} className="btn-secondary min-h-[40px] rounded-md px-md text-status-error">Reject</button></div></article>) : <p className="text-body-sm text-on-surface-muted">No incoming requests are pending.</p>}</section>
    <section className="space-y-sm"><h4 className="font-semibold">Your submitted requests</h4>{outgoing.length ? <div className="overflow-x-auto rounded-md border border-border-subtle"><table className="w-full min-w-[680px] text-left text-body-sm"><thead className="bg-surface-elevated"><tr><th className="p-sm">Resource</th><th>Owner</th><th>Status</th><th>Submitted</th></tr></thead><tbody>{outgoing.map((item) => <tr key={item.id} className="border-t border-border-subtle"><td className="p-sm font-semibold">{item.roomCode} — {item.roomName} · {item.roomType}</td><td>{item.owningDepartmentCode}</td><td><span className="capitalize">{item.status}</span></td><td>{new Date(item.createdAt).toLocaleString()}</td></tr>)}</tbody></table></div> : <p className="text-body-sm text-on-surface-muted">No resource requests submitted.</p>}</section>
  </section>;
}
