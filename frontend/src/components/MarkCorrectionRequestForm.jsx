import React, { useEffect, useMemo, useState } from 'react';
import { managementApi } from '../management-api.js';
import StatusBanner from './StatusBanner.jsx';

const lecture = ['quiz1','quiz2','quiz3','quiz4','assignment1','assignment2','assignment3','assignment4','mid','final'];
const lab = [...Array.from({ length: 16 }, (_, index) => `task${String(index + 1).padStart(2, '0')}`), 'lab_paper', 'viva'];

export default function MarkCorrectionRequestForm({ offeringId }) {
  const [data, setData] = useState(null);
  const [form, setForm] = useState({ studentId: '', componentCode: '', score: '', reason: '' });
  const [status, setStatus] = useState({ pending: false, error: '', success: '' });
  useEffect(() => { managementApi.teacherGradebook(offeringId).then(setData).catch(() => setData(null)); }, [offeringId]);
  const components = useMemo(() => data?.offering?.deliveryType === 'lab' ? lab : lecture, [data]);
  if (!data?.offering?.firstSubmittedAt || data.editable) return null;
  const submit = async (event) => {
    event.preventDefault(); setStatus({ pending: true, error: '', success: '' });
    try { const result = await managementApi.requestAcademicCorrection({ kind: 'mark', offeringId, studentId: form.studentId, componentCode: form.componentCode, proposedValue: Number(form.score), reason: form.reason.trim() }); setStatus({ pending: false, error: '', success: `Update request submitted with status: ${result.status}.` }); setForm({ studentId: '', componentCode: '', score: '', reason: '' }); }
    catch (error) { setStatus({ pending: false, error: error.message, success: '' }); }
  };
  return <form onSubmit={submit} className="flat-card space-y-md p-lg"><div><h2 className="text-headline-md">Request a marks update</h2><p className="mt-xs text-body-sm text-on-surface-muted">The normal editing window is closed. The saved mark remains unchanged until an administrator approves this request.</p></div>{status.error&&<StatusBanner type="error" message={status.error}/>} {status.success&&<StatusBanner type="success" message={status.success}/>}<div className="grid gap-md sm:grid-cols-2"><label className="space-y-xs text-label-md"><span>Student</span><select required className="input-flat min-h-[44px] w-full px-md" value={form.studentId} onChange={(event)=>setForm({...form,studentId:event.target.value})}><option value="">Select student…</option>{data.students.map((student)=><option key={student.id} value={student.id}>{student.registrationNumber} · {student.name}</option>)}</select></label><label className="space-y-xs text-label-md"><span>Assessment item</span><select required className="input-flat min-h-[44px] w-full px-md" value={form.componentCode} onChange={(event)=>setForm({...form,componentCode:event.target.value})}><option value="">Select item…</option>{components.map((code)=><option key={code} value={code}>{code.replace('_',' ')}</option>)}</select></label><label className="space-y-xs text-label-md"><span>Proposed mark</span><input required type="number" min="0" step="0.0625" className="input-flat min-h-[44px] w-full px-md" value={form.score} onChange={(event)=>setForm({...form,score:event.target.value})}/></label><label className="space-y-xs text-label-md"><span>Reason</span><input required minLength="5" className="input-flat min-h-[44px] w-full px-md" value={form.reason} onChange={(event)=>setForm({...form,reason:event.target.value})}/></label></div><button disabled={status.pending} className="btn-primary min-h-[44px] rounded-md px-lg">{status.pending?'Sending request…':'Request marks update'}</button></form>;
}
