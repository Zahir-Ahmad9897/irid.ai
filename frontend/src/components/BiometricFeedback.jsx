import React from 'react';
import { AlertTriangle, Camera, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';

export function recoveryFor(message = '') {
  const value = String(message).toLowerCase();
  if (value.includes('multiple face')) return {
    title: 'Multiple faces detected',
    steps: ['Use an image containing one person only.', 'Keep other people outside the frame.', 'Center the intended face before trying again.'],
    action: 'Choose another image',
  };
  if (value.includes('no face')) return {
    title: 'No face found',
    steps: ['Move the face closer to the camera.', 'Use even lighting and avoid strong backlighting.', 'Remove anything covering the eyes or most of the face.'],
    action: 'Choose another image',
  };
  if (value.includes('spoof') || value.includes('presentation attack') || value.includes('liveness')) return {
    title: 'Live-person check not completed',
    steps: ['Look directly toward the camera.', 'Keep the face evenly lit and fully visible.', 'Move naturally and do not present a photo or screen.'],
    action: 'Try again',
  };
  if (value.includes('unavailable') || value.includes('network') || value.includes('failed to fetch')) return {
    title: 'Verification service is temporarily unavailable',
    steps: ['Keep this page open.', 'Check the network connection.', 'Retry after a short pause; use the approved manual process if service remains unavailable.'],
    action: 'Retry verification',
  };
  return {
    title: 'Verification could not be completed',
    steps: ['Confirm the image is JPG, PNG, or WebP.', 'Use a clear, front-facing image.', 'Retry once, then use the approved manual verification process.'],
    action: 'Try again',
  };
}

export function RecognitionProgress({ message = 'Analyzing face…' }) {
  return (
    <div role="status" aria-live="polite" className="rounded-lg border border-status-info-border bg-status-info-bg p-md">
      <div className="flex items-center gap-sm">
        <Loader2 className="h-5 w-5 animate-spin text-status-info motion-reduce:animate-none" aria-hidden="true" />
        <div>
          <p className="text-body-sm font-semibold text-on-surface">{message}</p>
          <p className="mt-xs text-caption text-on-surface-muted">Detecting, aligning, and comparing biometric features. The image is not stored.</p>
        </div>
      </div>
    </div>
  );
}

export function BiometricRecoveryPanel({ message, onRetry, onReset }) {
  const recovery = recoveryFor(message);
  return (
    <div role="alert" className="rounded-lg border border-status-warning-border bg-status-warning-bg p-md text-on-surface">
      <div className="flex items-start gap-sm">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-status-warning" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <h3 className="text-label-md">{recovery.title}</h3>
          <p className="mt-xs text-body-sm text-on-surface-variant">{message}</p>
          <ul className="mt-sm list-disc space-y-xs pl-lg text-body-sm text-on-surface-variant">
            {recovery.steps.map((step) => <li key={step}>{step}</li>)}
          </ul>
          <div className="mt-md flex flex-wrap gap-sm">
            {onRetry && <button type="button" onClick={onRetry} className="btn-primary inline-flex min-h-[44px] items-center gap-xs rounded-md px-md"><RefreshCw className="h-4 w-4" aria-hidden="true" />{recovery.action}</button>}
            {onReset && <button type="button" onClick={onReset} className="btn-secondary inline-flex min-h-[44px] items-center gap-xs rounded-md px-md"><Camera className="h-4 w-4" aria-hidden="true" />Select a different image</button>}
          </div>
        </div>
      </div>
    </div>
  );
}

export function TemporalLivenessIndicator({ liveness, requiredFrames = 3 }) {
  if (!liveness) return null;
  const evaluated = Math.max(0, Number(liveness.frames_evaluated) || 0);
  const accepted = liveness.status === 'live';
  const shown = Math.min(evaluated, requiredFrames);
  const label = accepted
    ? `Live-person evidence accepted after ${evaluated} frame${evaluated === 1 ? '' : 's'}.`
    : `${shown} of ${requiredFrames} minimum frames evaluated; ${liveness.status === 'spoof' ? 'presentation attack suspected' : 'collecting more evidence'}.`;
  return (
    <div className="mt-sm space-y-xs" role="status" aria-live="polite">
      <div className="flex items-center justify-between gap-sm text-caption">
        <span className="inline-flex items-center gap-xs font-medium text-on-surface"><ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />Temporal liveness</span>
        <span className="text-on-surface-muted">{accepted ? 'Accepted' : `${shown}/${requiredFrames} frames`}</span>
      </div>
      <progress className="h-2 w-full accent-primary" max={requiredFrames} value={accepted ? requiredFrames : shown} aria-label={label} />
      <p className="text-caption text-on-surface-muted">{label}</p>
    </div>
  );
}
