import React, { useEffect, useState } from 'react';
import { CheckCircle2, XCircle } from 'lucide-react';
import { managementApi } from '../management-api.js';
import StatusBanner from './StatusBanner.jsx';

export default function AcademicCorrectionQueue() {
  const [items, setItems] = useState([]);
  const [status, setStatus] = useState({ pending: '', error: '', success: '' });
  const load = () => managementApi.academicCorrectionRequests().then((result) => setItems(result.requests || []));
  useEffect(() => { load().catch((error) => setStatus({ pending: '', error: error.message, success: '' })); }, []);
  const review = async (item, decision) => {
    const reason = window.prompt(`${decision === 'approved' ? 'Approval' : 'Rejection'} reason`, '');
    if (!reason?.trim()) return;
    setStatus({ pending: item.id, error: '', success: '' });
    try {
      await managementApi.reviewAcademicCorrection(item.id, { decision, reason: reason.trim() });
      await load();
      setStatus({ pending: '', error: '', success: `Correction request ${decision}.` });
    } catch (error) { setStatus({ pending: '', error: error.message, success: '' }); }
  };
  const pending = items.filter((item) => item.status === 'pending');
  return <section className="flat-card p-lg space-y-md" aria-labelledby="correction-queue-title">
    <div><h2 id="correction-queue-title" className="text-headline-md">Academic correction requests</h2><p className="mt-xs text-body-sm text-on-surface-muted">Approve or reject teacher requests made after the marks or attendance editing window closed.</p></div>
    {status.error && <StatusBanner type="error" message={status.error} />}{status.success && <StatusBanner type="success" message={status.success} />}
    {!pending.length ? <p className="text-body-sm text-on-surface-muted">No correction requests are pending.</p> : <ul className="divide-y divide-border-subtle rounded-lg border border-border-subtle">{pending.map((item) => <li key={item.id} className="p-md">
      <div className="flex flex-col gap-md sm:flex-row sm:items-center sm:justify-between"><div><p className="font-semibold">{item.courseCode} · {item.studentName}</p><p className="text-caption text-on-surface-muted">{item.registrationNumber || 'No registration number'} · {item.kind === 'mark' ? item.componentCode : 'Attendance'} · requested by {item.teacherName}</p><p className="mt-xs text-body-sm">{String(item.previousValue)} → <strong>{String(item.proposedValue)}</strong></p><p className="mt-xs text-body-sm text-on-surface-muted">Reason: {item.reason}</p></div><div className="flex gap-sm"><button type="button" disabled={status.pending === item.id} onClick={() => review(item, 'approved')} className="btn-primary inline-flex min-h-[44px] items-center gap-xs rounded-md px-md"><CheckCircle2 className="h-4 w-4" />Approve</button><button type="button" disabled={status.pending === item.id} onClick={() => review(item, 'rejected')} className="btn-secondary inline-flex min-h-[44px] items-center gap-xs rounded-md px-md text-status-error"><XCircle className="h-4 w-4" />Reject</button></div></div>
    </li>)}</ul>}
    {items.some((item) => item.status !== 'pending') && <details><summary className="cursor-pointer text-body-sm font-semibold">Reviewed requests</summary><ul className="mt-sm space-y-xs text-body-sm text-on-surface-muted">{items.filter((item) => item.status !== 'pending').map((item) => <li key={item.id}>{item.courseCode} · {item.studentName} — {item.status}</li>)}</ul></details>}
  </section>;
}
