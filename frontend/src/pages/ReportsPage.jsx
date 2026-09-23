import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { fetchLogs } from '../api.js';

export default function ReportsPage() {
  const [state, setState] = useState({ loading: true, error: '', logs: [] });
  const [date, setDate] = useState('');
  const load = () => {
    setState((current) => ({ ...current, loading: true, error: '' }));
    fetchLogs().then((data) => setState({ loading: false, error: '', logs: Array.isArray(data) ? data : data.logs || [] }))
      .catch((error) => setState({ loading: false, error: error.message || 'Recognition records could not be loaded.', logs: [] }));
  };
  useEffect(load, []);
  const filtered = useMemo(() => state.logs.filter((log) => !date || String(log.timestamp || '').slice(0, 10) === date), [state.logs, date]);
  const known = filtered.filter((log) => log.status === 'known').length;
  const unknown = filtered.filter((log) => log.status === 'unknown').length;
  return <div className="max-w-5xl space-y-lg">
    <header className="border-b border-border-subtle pb-lg">
      <p className="text-label-sm uppercase tracking-wider text-on-surface-muted">Security / Reports</p>
      <h1 className="text-headline-lg">Recognition report</h1>
      <p className="mt-xs text-body-sm text-on-surface-variant">Summary of records returned by the activity log. A match is recognition evidence, not an access decision.</p>
    </header>
    <div className="flex flex-wrap items-end gap-md">
      <div><label htmlFor="report-date" className="block text-label-md">Date</label><input id="report-date" type="date" value={date} onChange={(event) => setDate(event.target.value)} className="input-flat mt-xs min-h-[44px] px-md" /></div>
      {date && <button type="button" onClick={() => setDate('')} className="min-h-[44px] px-md text-body-sm text-primary">All available dates</button>}
      <Link to="/logs" className="ml-auto inline-flex min-h-[44px] items-center text-body-sm font-medium text-primary">Open entry logs and export CSV</Link>
    </div>
    {state.loading ? <p role="status" className="flat-card p-lg text-body-sm">Loading recognition records…</p>
      : state.error ? <div role="alert" className="flat-card p-lg text-body-sm text-status-error"><p>{state.error}</p><button type="button" onClick={load} className="mt-sm min-h-[40px] underline">Try again</button></div>
        : <section aria-label="Recognition summary" className="flat-card divide-y divide-border-subtle">
          <div className="flex items-center justify-between gap-md p-md"><span className="text-body-sm">Records returned</span><strong className="font-mono">{filtered.length}</strong></div>
          <div className="flex items-center justify-between gap-md p-md"><span className="text-body-sm">Known matches</span><strong className="font-mono">{known}</strong></div>
          <div className="flex items-center justify-between gap-md p-md"><span className="text-body-sm">Unknown detections</span><strong className="font-mono">{unknown}</strong></div>
          {filtered.length === 0 && <p className="p-md text-body-sm text-on-surface-muted">No records found for this date in the returned log data.</p>}
        </section>}
    <p className="text-caption text-on-surface-muted">Figures summarize only the records returned by the current log request. They are not a full historical or attendance report.</p>
  </div>;
}
