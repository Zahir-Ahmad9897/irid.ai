import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button, EmptyState, Feedback, Field } from '../ledger.jsx';
import { Dialog, SkeletonCard } from '../ui.jsx';
import { edgeApi } from '../../edge-api.js';
import { formatScore, isPendingReview, mergeEdgeEvents, reviewAttendanceMessage } from '../../lib/edgeEvents.js';
import IdentityPicker from './IdentityPicker.jsx';
import { AlertBadge, EventTime, IdentityLabel, LivenessLabel, NightBadge, OutcomeBadge, ScorePair } from './EdgeShared.jsx';

const PAGE_SIZE = 50;
const NOTE_LIMIT = 500;
const DONE_MESSAGES = { confirm: 'Decision confirmed.', reject: 'Decision rejected.', reassign: 'Event reassigned.' };

/**
 * Pending Review / Spoof-suspected events. An item leaves the queue only after
 * the server accepts the review; failures stay inline on the item.
 */
export default function EdgeReviewQueue({ subscribe, onReviewed, onCountChange }) {
  const [items, setItems] = useState([]);
  const [status, setStatus] = useState({ loading: true, error: '', loadingMore: false, hasMore: false });
  const [reloadKey, setReloadKey] = useState(0);
  const [itemState, setItemState] = useState({}); // event_id -> { note, busy, error }
  const [reassignTarget, setReassignTarget] = useState(null);
  const [selectedIdentity, setSelectedIdentity] = useState(null);
  const [announcement, setAnnouncement] = useState('');
  const [attendanceNotice, setAttendanceNotice] = useState(null); // { tone, text }
  const headingRef = useRef(null);
  const itemRefs = useRef(new Map());

  useEffect(() => {
    const controller = new AbortController();
    setStatus({ loading: true, error: '', loadingMore: false, hasMore: false });
    edgeApi.listEvents({ pending: true, limit: PAGE_SIZE }, { signal: controller.signal })
      .then((data) => {
        const events = data.events || [];
        setItems(mergeEdgeEvents([], events, Infinity));
        setStatus({ loading: false, error: '', loadingMore: false, hasMore: events.length === PAGE_SIZE });
      })
      .catch((error) => {
        if (error?.name === 'AbortError') return;
        setStatus({ loading: false, error: error.message || 'The review queue could not be loaded.', loadingMore: false, hasMore: false });
      });
    return () => controller.abort();
  }, [reloadKey]);

  // New pending events arrive over the live stream; resolved ones leave.
  useEffect(() => subscribe((event) => {
    setItems((current) => {
      if (isPendingReview(event)) return mergeEdgeEvents(current, event, Infinity);
      return current.some((item) => item.event_id === event.event_id)
        ? current.filter((item) => item.event_id !== event.event_id)
        : current;
    });
  }), [subscribe]);

  useEffect(() => { onCountChange?.(items.length); }, [items.length, onCountChange]);

  const loadMore = async () => {
    const last = items[items.length - 1];
    if (!last) return;
    setStatus((current) => ({ ...current, loadingMore: true, error: '' }));
    try {
      const data = await edgeApi.listEvents({ pending: true, before: last.decided_at, limit: PAGE_SIZE });
      const events = data.events || [];
      setItems((current) => mergeEdgeEvents(current, events, Infinity));
      setStatus((current) => ({ ...current, loadingMore: false, hasMore: events.length === PAGE_SIZE }));
    } catch (error) {
      setStatus((current) => ({ ...current, loadingMore: false, error: error.message || 'Older events could not be loaded.' }));
    }
  };

  const patchItem = (eventId, patch) => setItemState((current) => ({ ...current, [eventId]: { ...current[eventId], ...patch } }));

  const submitReview = useCallback(async (event, action, identity) => {
    const note = itemState[event.event_id]?.note || '';
    patchItem(event.event_id, { busy: action, error: '' });
    try {
      const updated = await edgeApi.reviewEvent(event.event_id, { action, personId: identity?.id, note });
      const index = items.findIndex((item) => item.event_id === event.event_id);
      const next = items[index + 1] || items[index - 1];
      setItems((current) => current.filter((item) => item.event_id !== event.event_id));
      setItemState((current) => { const copy = { ...current }; delete copy[event.event_id]; return copy; });
      onReviewed?.(updated);
      const attendanceText = action === 'reassign' ? reviewAttendanceMessage(updated?.attendance, identity?.name) : '';
      setAttendanceNotice(attendanceText ? { tone: updated.attendance.marked ? 'success' : 'warning', text: attendanceText } : null);
      setAnnouncement([action === 'reassign' && identity ? `Event reassigned to ${identity.name}.` : DONE_MESSAGES[action], attendanceText].filter(Boolean).join(' '));
      setReassignTarget(null);
      setSelectedIdentity(null);
      requestAnimationFrame(() => (next ? itemRefs.current.get(next.event_id) : headingRef.current)?.focus());
      return true;
    } catch (error) {
      patchItem(event.event_id, { busy: '', error: error.message || 'The review could not be saved.' });
      return false;
    }
  }, [itemState, items, onReviewed]);

  const openReassign = (event) => { setSelectedIdentity(null); setReassignTarget(event); };
  const reassignState = reassignTarget ? itemState[reassignTarget.event_id] || {} : {};

  return (
    <section aria-labelledby="edge-review-title" className="space-y-md">
      <div className="flex flex-wrap items-end justify-between gap-md">
        <div>
          <h2 id="edge-review-title" ref={headingRef} tabIndex={-1} className="text-headline-md text-on-surface">Review queue</h2>
          <p className="text-body-sm text-on-surface-variant">
            Decisions the system could not settle on its own. Confirm accepts the recorded outcome, Reject marks it as wrong,
            and Reassign links it to an enrolled identity.
          </p>
        </div>
        <Button variant="secondary" onClick={() => setReloadKey((key) => key + 1)} busy={status.loading}>
          <RefreshCw aria-hidden="true" /> Refresh
        </Button>
      </div>

      <p className="sr-only" role="status" aria-live="polite">{announcement}</p>
      {status.error && <Feedback tone="error">{status.error}</Feedback>}
      {attendanceNotice && <Feedback tone={attendanceNotice.tone}>{attendanceNotice.text}</Feedback>}

      {status.loading && !items.length && <div className="grid gap-md"><SkeletonCard /><SkeletonCard /></div>}
      {!status.loading && !status.error && !items.length && (
        <div className="flat-card">
          <EmptyState title="Nothing to review" description="Events marked Review required or Spoof suspected appear here until an operator decides them." />
        </div>
      )}

      {items.length > 0 && (
        <ul className="grid gap-md" aria-label="Pending events">
          {items.map((event) => {
            const state = itemState[event.event_id] || {};
            const noteId = `edge-review-note-${event.event_id}`;
            return (
              <li key={event.event_id} ref={(node) => { if (node) itemRefs.current.set(event.event_id, node); else itemRefs.current.delete(event.event_id); }}
                tabIndex={-1} aria-labelledby={`${noteId}-title`}
                className={`flat-card space-y-sm p-md ${event.alert ? 'edge-alert-card' : ''}`}>
                <div className="flex flex-wrap items-center gap-sm">
                  <OutcomeBadge outcome={event.outcome} />
                  {event.alert && <AlertBadge />}
                  {event.night_mode && <NightBadge />}
                  <h3 id={`${noteId}-title`} className="text-body-md font-semibold text-on-surface">
                    {event.camera_name || 'Unnamed camera'}
                  </h3>
                  <span className="text-caption text-on-surface-muted"><EventTime value={event.decided_at || event.captured_at} withDate /></span>
                </div>
                <dl className="grid gap-x-lg gap-y-xs text-body-sm sm:grid-cols-3">
                  <div><dt className="text-caption text-on-surface-muted">Name or temporary ID</dt><dd><IdentityLabel event={event} /></dd></div>
                  <div><dt className="text-caption text-on-surface-muted">Similarity · margin</dt><dd><ScorePair event={event} /></dd></div>
                  <div><dt className="text-caption text-on-surface-muted">Liveness</dt><dd><LivenessLabel event={event} /></dd></div>
                </dl>
                <Field id={noteId} label="Review note (optional)" multiline rows={2} maxLength={NOTE_LIMIT}
                  hint={`${(state.note || '').length}/${NOTE_LIMIT} characters`}
                  value={state.note || ''} disabled={Boolean(state.busy)}
                  onChange={(change) => patchItem(event.event_id, { note: change.target.value.slice(0, NOTE_LIMIT) })} />
                {state.error && !reassignTarget && <Feedback tone="error">{state.error}</Feedback>}
                <div className="flex flex-wrap gap-sm">
                  <Button variant="primary" busy={state.busy === 'confirm'} disabled={Boolean(state.busy)} onClick={() => submitReview(event, 'confirm')}>Confirm</Button>
                  <Button variant="secondary" busy={state.busy === 'reject'} disabled={Boolean(state.busy)} onClick={() => submitReview(event, 'reject')}>Reject</Button>
                  <Button variant="secondary" disabled={Boolean(state.busy)} onClick={() => openReassign(event)}>Reassign…</Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {status.hasMore && (
        <div className="flex justify-center">
          <Button variant="secondary" busy={status.loadingMore} onClick={loadMore}>Load older events</Button>
        </div>
      )}

      <Dialog
        open={Boolean(reassignTarget)}
        onClose={() => { if (!reassignState.busy) { setReassignTarget(null); setSelectedIdentity(null); } }}
        title="Reassign event"
        size="lg"
        footer={(
          <>
            <Button variant="secondary" disabled={Boolean(reassignState.busy)} onClick={() => { setReassignTarget(null); setSelectedIdentity(null); }}>Cancel</Button>
            <Button variant="primary" busy={reassignState.busy === 'reassign'} disabled={!selectedIdentity}
              onClick={() => submitReview(reassignTarget, 'reassign', selectedIdentity)}>
              {selectedIdentity ? `Reassign to ${selectedIdentity.name}` : 'Choose an identity'}
            </Button>
          </>
        )}
      >
        {reassignTarget && (
          <div className="space-y-md">
            <p className="text-body-sm text-on-surface-variant">
              {reassignTarget.camera_name || 'Unnamed camera'}: similarity {formatScore(reassignTarget.similarity)}, margin {formatScore(reassignTarget.margin)}.
              The review note entered on the event is saved with this decision.
            </p>
            <IdentityPicker value={selectedIdentity} onChange={setSelectedIdentity} />
            {reassignState.error && <Feedback tone="error">{reassignState.error}</Feedback>}
          </div>
        )}
      </Dialog>
    </section>
  );
}
