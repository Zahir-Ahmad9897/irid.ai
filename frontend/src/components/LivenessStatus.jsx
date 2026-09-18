import React from 'react';
import { RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';

const STATES = {
  live: {
    Icon: ShieldCheck,
    label: 'Live',
    classes: 'bg-status-success-bg text-status-success',
  },
  spoof: {
    Icon: ShieldAlert,
    label: 'Possible spoof',
    classes: 'bg-status-error-bg text-status-error',
  },
  uncertain: {
    Icon: RefreshCw,
    label: 'Uncertain — retry',
    classes: 'bg-status-warning-bg text-status-warning',
  },
};

export default function LivenessStatus({ liveness, compact = false }) {
  if (!liveness) return null;
  const state = STATES[liveness.status] || STATES.uncertain;
  const { Icon } = state;
  const details = [];
  if (typeof liveness.score === 'number') details.push(`${(liveness.score * 100).toFixed(1)}% score`);
  if (liveness.frames_evaluated > 1) details.push(`${liveness.frames_evaluated} frames`);

  return (
    <div className={compact ? '' : 'space-y-xs'}>
      <span className={`inline-flex items-center gap-xs rounded-full px-sm py-1 text-caption font-semibold ${state.classes}`}>
        <Icon aria-hidden="true" className="w-3.5 h-3.5" />
        {state.label}
      </span>
      {!compact && details.length > 0 && (
        <p className="text-caption text-on-surface-muted">Liveness: {details.join(' · ')}</p>
      )}
    </div>
  );
}
