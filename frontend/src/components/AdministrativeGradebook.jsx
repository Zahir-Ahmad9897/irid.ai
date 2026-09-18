import React, { useEffect, useMemo, useState } from 'react';
import { Save, X } from 'lucide-react';
import { managementApi } from '../management-api.js';
import StatusBanner from './StatusBanner.jsx';

export default function AdministrativeGradebook({ offeringId, onClose }) {
  const [data, setData] = useState(null);
  const [drafts, setDrafts] = useState({});
  const [reason, setReason] = useState('');
  const [status, setStatus] = useState({ pending: '', error: '', success: '' });
  const load = () => managementApi.adminGradebook(offeringId).then(setData);
  useEffect(() => { load().catch((error) => setStatus((old) => ({ ...old, error: error.message }))); }, [offeringId]);
  const components = useMemo(() => data?.offering.deliveryType === 'lab'
    ? [...Array.from({ length: 16 }, (_, index) => `task${String(index + 1).padStart(2, '0')}`), 'lab_paper', 'viva']
    : ['quiz1', 'quiz2', 'quiz3', 'quiz4', 'assignment1', 'assignment2', 'assignment3', 'assignment4', 'mid', 'final'], [data]);
  const scoreMap = useMemo(() => Object.fromEntries((data?.students || []).flatMap((student) => student.scores.map((score) => [`${student.id}:${score.componentCode}`, score.score]))), [data]);
  const maximum = (code) => code.startsWith('task') ? 1.5625 : code.startsWith('quiz') ? 2.5 : code.startsWith('assignment') ? 3 : code === 'mid' || code === 'lab_paper' ? 25 : 50;
  const save = async (studentId, componentCode) => {
    const key = `${studentId}:${componentCode}`; const value = drafts[key] ?? scoreMap[key];
    if (!reason.trim()) return setStatus({ pending: '', error: 'Enter a correction reason first.', success: '' });
    setStatus({ pending: key, error: '', success: '' });
    try { await managementApi.adminSaveScore(offeringId, { studentId, componentCode, score: Number(value), reason: reason.trim() }); await load(); setStatus({ pending: '', error: '', success: 'Correction saved with an audit record. The affected staff were notified.' }); }
    catch (error) { setStatus({ pending: '', error: error.message, success: '' }); }
  };
  if (!data) return <section className="flat-card p-lg">{status.error ? <StatusBanner type="error" message={status.error} /> : <p role="status">Loading gradebook…</p>}</section>;
  return <section className="flat-card overflow-hidden" aria-labelledby="admin-gradebook-title">
    <header className="flex items-start justify-between gap-md border-b border-border-subtle p-lg"><div><h2 id="admin-gradebook-title" className="text-headline-md">{data.offering.courseCode} — {data.offering.courseTitle}</h2><p className="text-body-sm text-on-surface-muted">{data.offering.semester} · Teacher: {data.offering.teacherName}</p></div><button type="button" onClick={onClose} aria-label="Close gradebook" className="grid min-h-[44px] min-w-[44px] place-items-center rounded-md hover:bg-surface-hover"><X className="h-5 w-5" /></button></header>
    <div className="space-y-md p-lg">{status.error && <StatusBanner type="error" message={status.error} />}{status.success && <StatusBanner type="success" message={status.success} />}{!data.canCorrect && <StatusBanner type="warning" message="Read only. Administrative corrections open only after the teacher's 24-hour editing window closes." />}<label className="block text-label-md" htmlFor="correction-reason">Correction reason</label><textarea id="correction-reason" className="input-flat min-h-[80px] w-full rounded-md p-md" value={reason} onChange={(event) => setReason(event.target.value)} maxLength="500" placeholder="Explain why this mark is being changed. This is included in the notification and audit trail." /></div>
    <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left text-body-sm"><thead><tr className="border-y border-border-subtle"><th className="px-lg py-sm">Registration</th><th className="px-lg py-sm">Student</th>{components.map((code) => <th key={code} className="px-sm py-sm">{code.replace('_', ' ')} / {maximum(code)}</th>)}</tr></thead><tbody>{data.students.map((student) => <tr key={student.id} className="border-b border-border-subtle"><td className="px-lg py-sm font-mono">{student.registrationNumber}</td><td className="px-lg py-sm font-medium">{student.name}</td>{components.map((code) => { const key = `${student.id}:${code}`; return <td key={code} className="px-sm py-sm"><div className="flex items-center gap-xs"><input type="number" min="0" max={maximum(code)} step="0.0625" disabled={!data.canCorrect} value={drafts[key] ?? scoreMap[key] ?? ''} onChange={(event) => setDrafts((old) => ({ ...old, [key]: event.target.value }))} aria-label={`${code} for ${student.name}`} className="input-flat min-h-[40px] w-20 rounded px-sm" /><button type="button" disabled={!data.canCorrect || status.pending === key} onClick={() => save(student.id, code)} aria-label={`Save ${code} for ${student.name}`} className="grid min-h-[40px] min-w-[40px] place-items-center rounded text-primary hover:bg-primary-soft disabled:opacity-40"><Save className="h-4 w-4" /></button></div></td>; })}</tr>)}</tbody></table></div>
  </section>;
}
