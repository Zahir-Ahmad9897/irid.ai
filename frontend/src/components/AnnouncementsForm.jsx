import React, { useState } from 'react';
import { Loader2, Megaphone, Send } from 'lucide-react';
import StatusBanner from './StatusBanner.jsx';
import { managementApi } from '../management-api.js';

export default function AnnouncementsForm({ audienceRole, audienceRoles, departments, onSent }) {
  const [message, setMessage] = useState('');
  const [targetRole, setTargetRole] = useState(audienceRole);
  const availableAudiences = audienceRoles || (audienceRole === 'teacher' ? ['teacher', 'student'] : [audienceRole]);
  const [departmentId, setDepartmentId] = useState(departments[0]?.id || '');
  const [state, setState] = useState({ pending: false, error: '', success: '' });
  const audience = targetRole === 'teacher' ? 'teachers' : targetRole === 'student' ? 'students' : 'department administrators';
  const submit = async (event) => {
    event.preventDefault(); setState({ pending: true, error: '', success: '' });
    try {
      const result = await managementApi.createAnnouncement({ message, targetRole, departmentId: ['teacher', 'student'].includes(targetRole) ? departmentId : undefined });
      setMessage(''); setState({ pending: false, error: '', success: `Announcement delivered to ${result.recipientCount} ${audience}.` }); onSent?.();
    } catch (error) { setState({ pending: false, error: error.message, success: '' }); }
  };
  return <form onSubmit={submit} className="flat-card p-lg space-y-md" aria-labelledby="announcement-compose-title">
    <header className="flex items-start gap-md"><div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-primary-subtle"><Megaphone className="h-5 w-5 text-primary" aria-hidden="true" /></div><div><h2 id="announcement-compose-title" className="text-headline-md">New announcement</h2><p className="mt-xs text-body-sm text-on-surface-muted">Send to {audience} only. Delivery and the sender are recorded in the audit log.</p></div></header>
    {state.error && <StatusBanner type="error" message={state.error} />}{state.success && <StatusBanner type="success" message={state.success} />}
    {availableAudiences.length > 1 && <div className="space-y-xs"><label htmlFor="announcement-audience" className="block text-label-md">Audience</label><select id="announcement-audience" className="input-flat min-h-[44px] w-full rounded-md px-md py-sm" value={targetRole} onChange={(event) => setTargetRole(event.target.value)}>{availableAudiences.map((role) => <option key={role} value={role}>{role === 'teacher' ? 'Teachers' : role === 'student' ? 'Students' : 'Department administrators'}</option>)}</select></div>}
    {['teacher', 'student'].includes(targetRole) && <div className="space-y-xs"><label htmlFor="announcement-department" className="block text-label-md">Department</label><select id="announcement-department" className="input-flat min-h-[44px] w-full rounded-md px-md py-sm" value={departmentId} onChange={(event) => setDepartmentId(event.target.value)} required><option value="">Select assigned department…</option>{departments.map((item) => <option key={item.id} value={item.id}>{item.code} — {item.name}</option>)}</select></div>}
    <div className="space-y-xs"><label htmlFor="announcement-message" className="block text-label-md">Message</label><textarea id="announcement-message" rows="5" maxLength="2000" required value={message} onChange={(event) => setMessage(event.target.value)} className="input-flat w-full resize-y rounded-md px-md py-sm text-body-md" placeholder={`Write a clear message for ${audience}…`} /><p className="text-right text-caption text-on-surface-muted">{message.length}/2000</p></div>
    {/* A25: confirm exactly who receives the message before sending. */}
    <p className="ledger-annotation" role="status">Recipients: all {audience}{['teacher', 'student'].includes(targetRole) ? (departmentId ? ` in ${departments.find((item) => item.id === departmentId)?.name || 'the selected department'}` : ' in the department you choose') : ' in your scope'}.</p>
    <button type="submit" disabled={state.pending || !message.trim() || (['teacher', 'student'].includes(targetRole) && !departmentId)} className="btn-primary inline-flex min-h-[44px] items-center gap-sm rounded-lg px-lg disabled:opacity-50">{state.pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Send className="h-4 w-4" aria-hidden="true" />}{state.pending ? 'Sending…' : `Send to ${audience}`}</button>
  </form>;
}
