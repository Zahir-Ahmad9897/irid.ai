import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Clock3, Users, XCircle } from 'lucide-react';
import { managementApi } from '../management-api.js';
import StatusBanner from './StatusBanner.jsx';

const MODULES = [
  ['timetable', 'Timetable'], ['security', 'Biometric security'], ['attendance_beta', 'Attendance'],
  ['assessments', 'Assessments'], ['obe', 'OBE'],
];

export default function SignupApprovalQueue({ onReviewed }) {
  const [state, setState] = useState({ loading: true, error: '', requests: [] });
  const [drafts, setDrafts] = useState({});
  const [busy, setBusy] = useState('');
  const load = useCallback(async () => {
    try {
      const result = await managementApi.signupRequests();
      setState({ loading: false, error: '', requests: result.requests || [] });
    } catch (error) { setState({ loading: false, error: error.message, requests: [] }); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const review = async (request, decision) => {
    const draft = drafts[request.id] || { plan: request.requestedPlan || 'alpha', modules: ['timetable'], note: '' };
    setBusy(request.id); setState((current) => ({ ...current, error: '' }));
    try {
      await managementApi.reviewSignupRequest(request.id, { ...draft, decision });
      await load(); onReviewed?.();
    } catch (error) { setState((current) => ({ ...current, error: error.message })); }
    finally { setBusy(''); }
  };
  const pending = state.requests.filter((item) => item.status === 'pending');
  return <section className="flat-card overflow-hidden" aria-labelledby="signup-approval-title">
    <div className="flex flex-col gap-sm border-b border-border-subtle p-lg sm:flex-row sm:items-start sm:justify-between">
      <div><div className="flex items-center gap-sm"><Users className="h-5 w-5 text-primary" aria-hidden="true"/><h2 id="signup-approval-title" className="text-headline-md">Signup approvals</h2></div><p className="mt-xs text-body-sm text-on-surface-muted">New accounts remain unable to sign in until you review access and activate a subscription.</p></div>
      <span className="inline-flex items-center gap-xs rounded-full bg-status-warning-bg px-sm py-xs text-caption font-semibold text-status-warning"><Clock3 className="h-4 w-4" aria-hidden="true"/>{pending.length} pending</span>
    </div>
    {state.error && <div className="p-md"><StatusBanner type="error" message={state.error}/></div>}
    {state.loading ? <p role="status" className="p-lg text-body-sm text-on-surface-muted">Loading signup requests…</p> : pending.length === 0 ? <div className="p-xl text-center"><CheckCircle2 className="mx-auto h-7 w-7 text-status-success" aria-hidden="true"/><p className="mt-sm font-semibold">All requests reviewed</p><p className="mt-xs text-body-sm text-on-surface-muted">New registrations will appear here.</p></div> : <div className="divide-y divide-border-subtle">{pending.map((request) => {
      const draft = drafts[request.id] || { plan: request.requestedPlan || 'alpha', modules: ['timetable'], note: '' };
      const update = (next) => setDrafts((current) => ({ ...current, [request.id]: { ...draft, ...next } }));
      return <article key={request.id} className="space-y-md p-lg">
        <div className="flex flex-col gap-sm sm:flex-row sm:justify-between"><div><p className="font-semibold">{request.organizationName || request.name}</p><p className="text-body-sm text-on-surface-muted">{request.name} · {request.email}</p></div><span className="text-caption font-semibold uppercase tracking-wide text-primary">{request.accountType === 'org_admin' ? 'Organization' : 'Timetable user'}</span></div>
        <div className="grid gap-md lg:grid-cols-[10rem_1fr_1fr]">
          <label className="space-y-xs text-label-md"><span>Plan</span><select className="input-flat min-h-[44px] w-full px-sm" value={draft.plan} onChange={(event)=>update({ plan:event.target.value })}>{['alpha','beta','gamma','sigma'].map((plan)=><option key={plan} value={plan}>{plan[0].toUpperCase()+plan.slice(1)}</option>)}</select></label>
          {request.accountType === 'org_admin' && <fieldset><legend className="mb-xs text-label-md">Active modules</legend><div className="flex flex-wrap gap-sm">{MODULES.map(([key,label])=><label key={key} className="flex min-h-[40px] items-center gap-xs rounded-md border border-border-subtle px-sm text-caption"><input type="checkbox" checked={draft.modules.includes(key)} onChange={(event)=>update({ modules:event.target.checked?[...draft.modules,key]:draft.modules.filter((item)=>item!==key) })}/>{label}</label>)}</div></fieldset>}
          <label className="space-y-xs text-label-md"><span>Review note (optional)</span><input className="input-flat min-h-[44px] w-full px-sm" value={draft.note} maxLength="500" onChange={(event)=>update({ note:event.target.value })} placeholder="Reason or onboarding note"/></label>
        </div>
        <div className="flex flex-wrap justify-end gap-sm"><button type="button" disabled={busy===request.id} onClick={()=>review(request,'reject')} className="inline-flex min-h-[44px] items-center gap-xs rounded-md border border-status-error-border px-md font-semibold text-status-error"><XCircle className="h-4 w-4"/>Reject</button><button type="button" disabled={busy===request.id || (request.accountType==='org_admin' && !draft.modules.length)} onClick={()=>review(request,'approve')} className="btn-primary inline-flex min-h-[44px] items-center gap-xs rounded-md px-md"><CheckCircle2 className="h-4 w-4"/>{busy===request.id?'Applying…':'Approve & activate'}</button></div>
      </article>;
    })}</div>}
  </section>;
}
