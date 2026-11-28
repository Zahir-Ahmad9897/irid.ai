// Decisions for the teacher attendance capture loop (FR-ATTEND-RECOG-002).

export const CAPTURE_INTERVAL_MS = 900;
export const MAX_BACKOFF_MS = 15_000;
// The class is over or no longer ours: stop capturing and release the camera.
export const TERMINAL_CAPTURE_STATUSES = [401, 403, 404, 409];

export const isTerminalCaptureError = (cause) => TERMINAL_CAPTURE_STATUSES.includes(cause?.status);

/** Exponential backoff for transient failures (network, 429, 5xx). */
export const nextBackoffMs = (current) => Math.min(MAX_BACKOFF_MS, current ? current * 2 : 2000);

/** Whether a frame should be sent now. */
export function shouldCapture({ hidden, now, backoffUntil, busy }) {
  return !busy && !hidden && now >= backoffUntil;
}

/** Milliseconds until the class end time, or null when unknown. */
export function msUntilClassEnd(endsAt, now = Date.now()) {
  if (!endsAt) return null;
  const end = new Date(endsAt).getTime();
  return Number.isFinite(end) ? Math.max(0, end - now) : null;
}
