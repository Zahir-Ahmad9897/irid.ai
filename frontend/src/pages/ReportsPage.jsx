import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { fetchRecognitionReport } from '../api.js';

export default function ReportsPage() {
  const [state, setState] = useState({ loading: true, error: '', report: null });
  const [date, setDate] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setState((current) => ({ ...current, loading: true, error: '' }));
    fetchRecognitionReport(date).then((report) => {
      if (!cancelled) setState({ loading: false, error: '', report });
    }).catch((error) => {
      if (!cancelled) setState({ loading: false, error: error.message || 'Recognition report could not be loaded.', report: null });
    });
    return () => { cancelled = true; };
  }, [date, reloadKey]);
  return <div className="max-w-5xl space-y-lg">
    <header className="border-b border-border-subtle pb-lg">
      <p className="text-label-sm uppercase tracking-wider text-on-surface-muted">Security / Reports</p>
      <h1 className="text-headline-lg">Recognition report</h1>
      <p className="mt-xs text-body-sm text-on-surface-variant">Counts across all recognition records in your authorized scope. A match is recognition evidence, not an access decision.</p>
    </header>
    <div className="flex flex-wrap items-end gap-md">
      <div><label htmlFor="report-date" className="block text-label-md">Date</label><input id="report-date" type="date" value={date} onChange={(event) => setDate(event.target.value)} className="input-flat mt-xs min-h-[44px] px-md" /></div>
      {date && <button type="button" onClick={() => setDate('')} className="min-h-[44px] px-md text-body-sm text-primary">All available dates</button>}
      <Link to="/logs" className="ml-auto inline-flex min-h-[44px] items-center text-body-sm font-medium text-primary">Open entry logs and export CSV</Link>
    </div>
    {state.loading ? <p role="status" className="flat-card p-lg text-body-sm">Loading recognition records…</p>
      : state.error ? <div role="alert" className="flat-card p-lg text-body-sm text-status-error"><p>{state.error}</p><button type="button" onClick={() => setReloadKey((key) => key + 1)} className="mt-sm min-h-[40px] underline">Try again</button></div>
        : <section aria-labelledby="report-period" className="flat-card divide-y divide-border-subtle">
          <h2 id="report-period" className="p-md text-label-md">Recognition counts · {date ? new Date(`${date}T00:00:00`).toLocaleDateString(undefined, { dateStyle: 'long' }) : 'all available dates'}</h2>
          <div className="flex items-center justify-between gap-md p-md"><span className="text-body-sm">Total detections</span><strong className="font-mono">{state.report?.total}</strong></div>
          <div className="flex items-center justify-between gap-md p-md"><span className="text-body-sm">Known matches</span><strong className="font-mono">{state.report?.known}</strong></div>
          <div className="flex items-center justify-between gap-md p-md"><span className="text-body-sm">Unknown detections</span><strong className="font-mono">{state.report?.unknown}</strong></div>
          {state.report?.total === 0 && <p className="p-md text-body-sm text-on-surface-muted">No recognition records found for this date.</p>}
        </section>}
    <p className="text-caption text-on-surface-muted">These are recognition counts, not course attendance or access decisions. Dates use the database timezone.</p>
  </div>;
}
