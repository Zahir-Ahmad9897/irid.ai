import React, { useEffect, useState } from 'react';
import { AlertTriangle, BellRing, HelpCircle, Loader2, Moon, ShieldAlert, UserCheck, Wifi, WifiOff } from 'lucide-react';
import { Badge, Button } from '../ledger.jsx';
import { formatScore, outcomeLabel } from '../../lib/edgeEvents.js';

const OUTCOME_STYLE = {
  known: ['success', UserCheck],
  unknown: ['neutral', HelpCircle],
  review: ['warning', AlertTriangle],
  spoof_suspected: ['error', ShieldAlert],
};

/** Outcome as text + icon (never colour alone). */
export function OutcomeBadge({ outcome }) {
  const [tone, Icon] = OUTCOME_STYLE[outcome] || ['neutral', HelpCircle];
  return <Badge tone={tone} icon={Icon}>{outcomeLabel(outcome)}</Badge>;
}

export function AlertBadge() {
  return <Badge tone="warning" icon={BellRing}>Alert</Badge>;
}

export function NightBadge() {
  return <Badge tone="info" icon={Moon}>Night</Badge>;
}

/** Name for known events, temporary ID for unknown faces. */
export function IdentityLabel({ event }) {
  if (event.display_name) {
    return <span className="font-semibold text-on-surface">{event.display_name}</span>;
  }
  if (event.temp_id) {
    return <span><span className="text-on-surface-muted">Temporary ID </span><span className="ledger-measure">{event.temp_id}</span></span>;
  }
  return <span className="text-on-surface-muted">No identity assigned</span>;
}

export function ScorePair({ event }) {
  return (
    <span className="ledger-measure whitespace-nowrap">
      <span className="sr-only">Similarity </span>{formatScore(event.similarity)}
      <span className="text-on-surface-muted"> · margin </span>{formatScore(event.margin)}
    </span>
  );
}

const LIVENESS_LABELS = { live: 'Live', spoof: 'Spoof', uncertain: 'Uncertain' };

export function LivenessLabel({ event }) {
  if (event.camera_purpose !== 'attendance') return <span className="text-on-surface-muted">Not applicable</span>;
  if (!event.liveness) return <span className="text-on-surface-muted">Pending</span>;
  return <span>{LIVENESS_LABELS[event.liveness] || event.liveness}</span>;
}

export function EventTime({ value, withDate = false }) {
  if (!value) return <span className="text-on-surface-muted">—</span>;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return <span className="text-on-surface-muted">—</span>;
  return (
    <time dateTime={date.toISOString()} title={date.toLocaleString()} className="ledger-measure whitespace-nowrap">
      {withDate ? date.toLocaleString() : date.toLocaleTimeString()}
    </time>
  );
}

function useSecondsUntil(timestamp) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!timestamp) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [timestamp]);
  return timestamp ? Math.max(0, Math.ceil((timestamp - now) / 1000)) : 0;
}

/** Visible, announced stream connection state with a manual reconnect. */
export function ConnectionStatus({ connection, onReconnect }) {
  const seconds = useSecondsUntil(connection.state === 'reconnecting' ? connection.retryAt : null);
  const view = {
    live: ['success', Wifi, 'Live stream connected'],
    connecting: ['info', Loader2, 'Connecting to live stream…'],
    reconnecting: ['warning', WifiOff, 'Stream interrupted — reconnecting'],
    stopped: ['error', WifiOff, 'Live stream stopped'],
  }[connection.state] || ['neutral', WifiOff, 'Live stream unavailable'];
  const [tone, Icon, label] = view;
  return (
    <div className="flex flex-wrap items-center gap-sm">
      {/* The live region carries the state only; the per-second countdown is
          visual so screen readers are not interrupted every second. */}
      <p role="status" aria-live="polite" className="flex flex-wrap items-center gap-sm">
        <Badge tone={tone} icon={Icon}>{label}</Badge>
        {connection.error && connection.state !== 'live' && (
          <span className="text-caption text-on-surface-muted">{connection.error}</span>
        )}
      </p>
      {connection.state === 'reconnecting' && (
        <span aria-hidden="true" className="ledger-measure text-caption text-on-surface-muted">in {seconds} s</span>
      )}
      {['reconnecting', 'stopped'].includes(connection.state) && (
        <Button variant="secondary" onClick={onReconnect}>Reconnect now</Button>
      )}
    </div>
  );
}

/** Native checkbox with a visible label and optional hint. */
export function Checkbox({ id, label, hint, checked, onChange, disabled }) {
  return (
    <div className="flex items-start gap-sm">
      <input id={id} type="checkbox" checked={checked} disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className="mt-1 h-[1.1rem] w-[1.1rem] shrink-0 accent-[var(--accent-primary)]" />
      <div className="min-w-0">
        <label htmlFor={id} className="text-body-sm font-semibold text-on-surface">{label}</label>
        {hint && <p id={`${id}-hint`} className="text-caption text-on-surface-muted">{hint}</p>}
      </div>
    </div>
  );
}
