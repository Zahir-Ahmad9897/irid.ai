import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Pause, Play } from 'lucide-react';
import { Button, EmptyState, Feedback, Select, Table } from '../ledger.jsx';
import { SkeletonRow } from '../ui.jsx';
import { edgeApi } from '../../edge-api.js';
import { OUTCOME_FILTERS, filterEdgeEvents, outcomeLabel } from '../../lib/edgeEvents.js';
import { AlertBadge, EventTime, IdentityLabel, LivenessLabel, NightBadge, OutcomeBadge, ScorePair } from './EdgeShared.jsx';

/**
 * Streaming event table. Rows come from the shared stream hook; filters are
 * applied client-side and also trigger a filtered REST backfill so older
 * matching events appear even if they predate this session.
 */
export default function EdgeLiveEvents({ rows, mergeRows, cameraOptions }) {
  const [cameraId, setCameraId] = useState('');
  const [outcome, setOutcome] = useState('');
  const [history, setHistory] = useState({ loading: true, error: '' });
  const [reloadKey, setReloadKey] = useState(0);
  const [paused, setPaused] = useState(false);
  const [frozenIds, setFrozenIds] = useState(null);
  const [alertAnnouncement, setAlertAnnouncement] = useState('');
  const scrollRef = useRef(null);
  const announcedRef = useRef(new Set());

  useEffect(() => {
    const controller = new AbortController();
    setHistory({ loading: true, error: '' });
    edgeApi.listEvents({ cameraId, outcome, limit: 50 }, { signal: controller.signal })
      .then((data) => {
        mergeRows(data.events || []);
        setHistory({ loading: false, error: '' });
      })
      .catch((error) => {
        if (error?.name === 'AbortError') return;
        setHistory({ loading: false, error: error.message || 'Recent events could not be loaded.' });
      });
    return () => controller.abort();
  }, [cameraId, outcome, reloadKey, mergeRows]);

  const filtered = useMemo(() => filterEdgeEvents(rows, { cameraId, outcome }), [rows, cameraId, outcome]);
  const visible = useMemo(
    () => (frozenIds ? filtered.filter((row) => frozenIds.has(row.event_id)) : filtered),
    [filtered, frozenIds],
  );
  const waiting = frozenIds ? filtered.length - visible.length : 0;
  const alertCount = visible.filter((row) => row.alert).length;

  // Announce new alerts once (screen readers), without announcing every event.
  useEffect(() => {
    const recent = Date.now() - 60_000; // history backfill is not announced as new
    const fresh = rows.find((row) => row.alert && !announcedRef.current.has(row.event_id)
      && Date.parse(row.decided_at || row.captured_at || '') >= recent);
    for (const row of rows) if (row.alert) announcedRef.current.add(row.event_id);
    if (announcedRef.current.size > 1000) announcedRef.current = new Set(rows.filter((row) => row.alert).map((row) => row.event_id));
    if (fresh) setAlertAnnouncement(`Alert: ${outcomeLabel(fresh.outcome)} at ${fresh.camera_name || 'a camera'}.`);
  }, [rows]);

  // Keep the newest event in view unless the operator paused auto-scroll.
  useEffect(() => {
    if (paused) return;
    const scroller = scrollRef.current?.querySelector('.ledger-table-scroll');
    if (scroller) scroller.scrollTop = 0;
  }, [visible, paused]);

  const togglePause = () => {
    if (paused) {
      setPaused(false);
      setFrozenIds(null);
    } else {
      setPaused(true);
      setFrozenIds(new Set(filtered.map((row) => row.event_id)));
    }
  };

  const changeFilter = (setter) => (event) => {
    setter(event.target.value);
    if (paused) { setPaused(false); setFrozenIds(null); }
  };

  return (
    <section aria-labelledby="edge-live-title" className="space-y-md">
      <div className="flex flex-wrap items-end justify-between gap-md">
        <div>
          <h2 id="edge-live-title" className="text-headline-md text-on-surface">Live events</h2>
          <p className="text-body-sm text-on-surface-variant">
            Newest first. Similarity and margin are evidence for a match decision, not proof of identity.
          </p>
        </div>
        <Button variant="secondary" onClick={togglePause} aria-pressed={paused}>
          {paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
          {paused ? `Resume auto-scroll${waiting ? ` (${waiting} new)` : ''}` : 'Pause auto-scroll'}
        </Button>
      </div>

      <div className="grid gap-md sm:grid-cols-2 lg:max-w-2xl">
        <Select label="Camera" value={cameraId} onChange={changeFilter(setCameraId)}>
          <option value="">All cameras</option>
          {cameraOptions.map((camera) => <option key={camera.id} value={camera.id}>{camera.name}</option>)}
        </Select>
        <Select label="Outcome" value={outcome} onChange={changeFilter(setOutcome)}>
          {OUTCOME_FILTERS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </Select>
      </div>

      <p className="sr-only" role="status" aria-live="polite">{alertAnnouncement}</p>
      <p className="text-caption text-on-surface-muted">
        Showing {visible.length} event{visible.length === 1 ? '' : 's'}{alertCount ? `, ${alertCount} with an alert` : ''}. The most recent 200 are kept on this page.
      </p>

      {history.error && (
        <Feedback tone="error">
          Recent events could not be loaded: {history.error}{' '}
          <button type="button" className="font-semibold underline" onClick={() => setReloadKey((key) => key + 1)}>Try again</button>
        </Feedback>
      )}

      <div ref={scrollRef}>
        <Table caption="Live recognition events" hideCaption density="compact" className="max-h-[65vh] ledger-stack">
          <thead>
            <tr>
              <th scope="col">Time</th>
              <th scope="col">Camera</th>
              <th scope="col">Outcome</th>
              <th scope="col">Name or temporary ID</th>
              <th scope="col">Similarity · margin</th>
              <th scope="col">Liveness</th>
              <th scope="col">Alert</th>
              <th scope="col">Attendance</th>
            </tr>
          </thead>
          <tbody>
            {history.loading && !visible.length && Array.from({ length: 4 }).map((_, index) => <SkeletonRow key={index} cols={8} />)}
            {!history.loading && !visible.length && (
              <tr>
                <td colSpan={8}>
                  <EmptyState
                    title={cameraId || outcome ? 'No events match these filters' : 'No recognition events yet'}
                    description={cameraId || outcome
                      ? 'Clear a filter to see other cameras or outcomes. New events appear here as edge nodes report them.'
                      : 'Events appear here as soon as a registered edge node reports a decision.'}
                  />
                </td>
              </tr>
            )}
            {visible.map((row) => (
              <tr key={row.event_id} className={row.alert ? 'edge-alert-row' : undefined}>
                <td data-label="Time"><EventTime value={row.decided_at || row.captured_at} /></td>
                <td data-label="Camera">
                  <span className="block">{row.camera_name || 'Unnamed camera'}</span>
                  {row.night_mode && <NightBadge />}
                </td>
                <td data-label="Outcome"><OutcomeBadge outcome={row.outcome} /></td>
                <td data-label="Name or temporary ID"><IdentityLabel event={row} /></td>
                <td data-label="Similarity · margin"><ScorePair event={row} /></td>
                <td data-label="Liveness"><LivenessLabel event={row} /></td>
                <td data-label="Alert">{row.alert ? <AlertBadge /> : <span className="text-on-surface-muted">None</span>}</td>
                <td data-label="Attendance">
                  {row.attendance_marked
                    ? <span className="inline-flex items-center gap-xs"><CheckCircle2 aria-hidden="true" className="h-4 w-4 text-status-success" />Attendance marked</span>
                    : <span className="text-on-surface-muted">{row.camera_purpose === 'attendance' ? 'Not marked' : 'Not applicable'}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
    </section>
  );
}
