import React, { useCallback, useEffect, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { managementApi } from '../management-api.js';
import StatusBanner from './StatusBanner.jsx';

const PLANS = ['alpha', 'beta', 'gamma', 'sigma'];

export default function ExternalTimetableDirectory() {
  const [state, setState] = useState({ loading: true, error: '', clients: [] });
  const [updating, setUpdating] = useState('');
  const load = useCallback(async () => {
    try {
      const result = await managementApi.externalTimetableClients();
      setState({ loading: false, error: '', clients: result.clients || [] });
    } catch (error) { setState({ loading: false, error: error.message, clients: [] }); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const update = async (client, changes) => {
    setUpdating(client.id); setState((current) => ({ ...current, error: '' }));
    try {
      await managementApi.updateExternalTimetableSubscription(client.id, { status: changes.status || client.status, plan: changes.plan || client.plan });
      await load();
    } catch (error) { setState((current) => ({ ...current, error: error.message })); }
    finally { setUpdating(''); }
  };
  return <section className="flat-card overflow-hidden" aria-labelledby="external-timetable-title">
    <div className="border-b border-border-subtle p-lg"><div className="flex items-center gap-sm"><CalendarClock className="h-5 w-5 text-primary" aria-hidden="true"/><h2 id="external-timetable-title" className="text-headline-md">External timetable clients</h2></div><p className="mt-xs text-body-sm text-on-surface-muted">Standalone accounts start active for testing. Change their plan or suspend generator access here.</p></div>
    {state.error && <div className="p-md"><StatusBanner type="error" message={state.error}/></div>}
    {state.loading ? <p role="status" className="p-lg text-body-sm text-on-surface-muted">Loading timetable clients…</p> : state.clients.length === 0 ? <p className="p-lg text-body-sm text-on-surface-muted">No external timetable clients have signed up.</p> : <div className="max-h-96 overflow-auto"><table className="w-full min-w-[680px] text-left text-body-sm"><thead className="sticky top-0 bg-surface-elevated"><tr><th className="px-lg py-sm">Client</th><th>Plan</th><th>Status</th><th>Workspace</th><th className="px-lg text-right">Control</th></tr></thead><tbody>{state.clients.map((client) => <tr key={client.id} className="border-t border-border-subtle"><td className="px-lg py-md"><p className="font-semibold">{client.name}</p><p className="text-caption text-on-surface-muted">{client.email}</p></td><td><select aria-label={`Plan for ${client.name}`} className="input-flat min-h-[40px] rounded-md px-sm" value={client.plan} disabled={updating === client.id} onChange={(event) => update(client,{ plan:event.target.value })}>{PLANS.map((plan)=><option key={plan} value={plan}>{plan[0].toUpperCase()+plan.slice(1)}</option>)}</select></td><td><span className={client.status === 'active' ? 'text-status-success' : 'text-status-warning'}>{client.status === 'active' ? 'Active' : 'Suspended'}</span></td><td className="text-caption text-on-surface-muted">{client.workspaceUpdatedAt ? new Date(client.workspaceUpdatedAt).toLocaleString() : 'Not saved yet'}</td><td className="px-lg text-right"><button type="button" disabled={updating === client.id} onClick={()=>update(client,{status:client.status === 'active'?'suspended':'active'})} className="btn-secondary min-h-[40px] rounded-md px-md">{updating === client.id ? 'Updating…' : client.status === 'active' ? 'Suspend' : 'Activate'}</button></td></tr>)}</tbody></table></div>}
  </section>;
}
