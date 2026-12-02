import React, { useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, Clock, Loader2, PauseCircle, UserCheck, VideoOff, X } from 'lucide-react';
import { useCamera } from '../hooks/useCamera.js';
import { recognizeAttendanceFaces } from '../api.js';
import BoundingBoxOverlay from './BoundingBoxOverlay.jsx';
import LivenessStatus from './LivenessStatus.jsx';
import { BiometricRecoveryPanel, TemporalLivenessIndicator } from './BiometricFeedback.jsx';
import { CAPTURE_INTERVAL_MS, isTerminalCaptureError, msUntilClassEnd, nextBackoffMs, shouldCapture } from '../lib/attendanceCapture.js';
import { formatSimilarity, mergeAcceptedFaces } from '../lib/attendanceReview.js';

const clock = (value) => new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

function useNow(intervalMs) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

function CaptureState({ ended, status, hidden, retrying }) {
  const state = ended
    ? { Icon: VideoOff, label: 'Camera stopped', classes: 'bg-surface-base text-on-surface-muted' }
    : status !== 'active'
      ? { Icon: Loader2, label: status === 'requesting' ? 'Starting camera' : 'Camera unavailable', classes: 'bg-surface-base text-on-surface-muted' }
      : hidden
        ? { Icon: PauseCircle, label: 'Paused — tab hidden', classes: 'bg-status-warning-bg text-status-warning' }
        : retrying
          ? { Icon: Loader2, label: 'Retrying', classes: 'bg-status-warning-bg text-status-warning' }
          : { Icon: Camera, label: 'Scanning', classes: 'bg-status-success-bg text-status-success' };
  const { Icon } = state;
  return (
    <span className={`inline-flex items-center gap-xs rounded-full px-sm py-xs text-caption font-semibold ${state.classes}`}>
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />{state.label}
    </span>
  );
}

export default function AttendanceWebcamPanel({ sessionId, courseTitle, endsAt, onClose }) {
  const { videoRef, status, error, start, stop } = useCamera();
  const canvasRef = useRef(null); const busyRef = useRef(false);
  const streamIdRef = useRef(crypto.randomUUID().replaceAll('-', ''));
  const [faces, setFaces] = useState([]);
  const [dims, setDims] = useState({ w: 0, h: 0 });
  const [scanError, setScanError] = useState('');
  const [scanning, setScanning] = useState(false);
  const [ended, setEnded] = useState('');
  const [accepted, setAccepted] = useState(() => new Map());
  const [hidden, setHidden] = useState(() => document.hidden);
  const backoffRef = useRef({ delay: 0, until: 0 });
  const now = useNow(30_000);

  useEffect(() => { start(); return stop; }, [start, stop]);
  const endCapture = (message) => { setEnded(message); setFaces([]); stop(); };

  useEffect(() => {
    const remaining = msUntilClassEnd(endsAt);
    if (remaining === null) return undefined;
    const timer = setTimeout(() => endCapture('The class end time has been reached. Attendance is ready for your review.'), remaining);
    return () => clearTimeout(timer);
  }, [endsAt]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onVisibility = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(() => {
    const closeOnEscape = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);

  useEffect(() => {
    if (status !== 'active' || ended) return undefined;
    let cancelled = false;
    const scan = () => {
      const video = videoRef.current; const canvas = canvasRef.current;
      if (cancelled || !video || !canvas || video.readyState < 2) return;
      if (!shouldCapture({ hidden: document.hidden, now: Date.now(), backoffUntil: backoffRef.current.until, busy: busyRef.current })) return;
      canvas.width = video.videoWidth; canvas.height = video.videoHeight;
      canvas.getContext('2d').drawImage(video, 0, 0);
      busyRef.current = true; setScanning(true);
      canvas.toBlob(async (blob) => {
        try {
          if (!blob) return;
          const result = await recognizeAttendanceFaces(blob, sessionId, streamIdRef.current);
          backoffRef.current = { delay: 0, until: 0 };
          if (!cancelled) {
            setFaces(result.data.predictions);
            setDims(result.imageDims);
            setAccepted((previous) => mergeAcceptedFaces(previous, result.data.predictions));
            setScanError('');
          }
        } catch (cause) {
          if (cancelled) return;
          if (isTerminalCaptureError(cause)) { cancelled = true; clearInterval(timer); endCapture(cause.message); return; }
          const delay = nextBackoffMs(backoffRef.current.delay);
          backoffRef.current = { delay, until: Date.now() + delay };
          setScanError(`${cause.message} Retrying in ${Math.round(delay / 1000)} s.`);
        } finally {
          busyRef.current = false;
          if (!cancelled) setScanning(false);
        }
      }, 'image/jpeg', 0.85);
    };
    const timer = setInterval(scan, CAPTURE_INTERVAL_MS); scan();
    return () => { cancelled = true; clearInterval(timer); busyRef.current = false; };
  }, [sessionId, status, videoRef, ended]); // eslint-disable-line react-hooks/exhaustive-deps

  const remainingMs = msUntilClassEnd(endsAt, now);
  const acceptedList = [...accepted.entries()].sort((a, b) => a[1].name.localeCompare(b[1].name));

  return (
    <section className="flat-card overflow-hidden" aria-labelledby="attendance-camera-title">
      <header className="flex flex-wrap items-start justify-between gap-md border-b border-border-subtle p-lg">
        <div className="min-w-0">
          <p className="text-label-md text-primary">Live attendance · this device camera</p>
          <h2 id="attendance-camera-title" className="text-headline-md">{courseTitle}</h2>
          <div className="mt-sm flex flex-wrap items-center gap-sm" aria-live="polite">
            <CaptureState ended={ended} status={status} hidden={hidden} retrying={Boolean(scanError)} />
            {endsAt && !ended && (
              <span className="inline-flex items-center gap-xs text-caption text-on-surface-muted">
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                Ends {clock(endsAt)}{remainingMs !== null && ` · ${Math.max(0, Math.ceil(remainingMs / 60_000))} min left`}
              </span>
            )}
          </div>
        </div>
        <button type="button" onClick={onClose} className="grid min-h-[44px] min-w-[44px] place-items-center rounded-md hover:bg-surface-hover" aria-label="Close attendance camera">
          <X aria-hidden="true" />
        </button>
      </header>

      <div className="space-y-md p-lg">
        {ended && (
          <div role="status" className="flex flex-wrap items-center justify-between gap-sm rounded-md border border-status-info-border bg-status-info-bg px-md py-sm text-body-sm text-status-info">
            <span><span className="font-semibold">Camera stopped.</span> {ended}</span>
            <button type="button" onClick={onClose} className="btn-primary min-h-[44px] rounded-md px-md">Close camera</button>
          </div>
        )}
        {!ended && (error || scanError) && (
          <BiometricRecoveryPanel message={error || scanError} onRetry={() => { setScanError(''); backoffRef.current = { delay: 0, until: 0 }; if (status !== 'active') start(); }} />
        )}

        <div className="grid gap-lg lg:grid-cols-3">
          <div className="relative aspect-video overflow-hidden rounded-lg border border-border-subtle bg-surface-base lg:col-span-2">
            {status === 'active' && !ended ? (
              <>
                <video ref={videoRef} muted playsInline className="h-full w-full object-contain" />
                <BoundingBoxOverlay faces={faces} imageDims={dims} matchColor="var(--status-success)" unknownColor="var(--status-error)" />
                {scanning && (
                  <span role="status" className="absolute right-3 top-3 inline-flex items-center gap-xs rounded-full bg-surface-elevated/90 px-sm py-1 text-caption text-on-surface">
                    <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />Analyzing frame…
                  </span>
                )}
              </>
            ) : (
              <div className="grid h-full place-items-center p-lg text-center text-on-surface-muted">
                {status === 'requesting' && !ended ? <Loader2 className="h-7 w-7 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : (
                  <div>
                    <VideoOff className="mx-auto h-7 w-7" aria-hidden="true" />
                    <p className="mt-sm text-body-sm">{ended ? 'Camera released for this class.' : 'Camera is unavailable.'}</p>
                    {!ended && <button type="button" onClick={() => start()} className="btn-primary mt-md min-h-[44px] rounded-md px-md">Retry webcam</button>}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="space-y-lg">
            <section aria-labelledby="accepted-students-title">
              <h3 id="accepted-students-title" className="flex items-center gap-xs text-label-md">
                <UserCheck className="h-4 w-4 text-status-success" aria-hidden="true" />Accepted so far ({acceptedList.length})
              </h3>
              {acceptedList.length ? (
                <ul className="mt-sm max-h-48 space-y-xs overflow-y-auto text-body-sm">
                  {acceptedList.map(([key, { name, at }]) => (
                    <li key={key} className="flex items-center justify-between gap-sm rounded-md bg-status-success-bg px-sm py-xs text-status-success">
                      <span className="flex items-center gap-xs text-on-surface"><CheckCircle2 className="h-4 w-4 text-status-success" aria-hidden="true" />{name}</span>
                      <span className="text-caption text-on-surface-muted">{clock(at)}</span>
                    </li>
                  ))}
                </ul>
              ) : <p className="mt-sm text-body-sm text-on-surface-muted">No student accepted yet. Students should face the camera one at a time.</p>}
              <p className="mt-xs text-caption text-on-surface-muted">Shown from this camera window only. The final roster, including students not accepted, appears when you stop the class.</p>
            </section>

            <section aria-labelledby="current-detections-title" aria-live="polite" aria-busy={scanning}>
              <h3 id="current-detections-title" className="text-label-md">Current frame</h3>
              {faces.length ? (
                <ul className="mt-sm space-y-sm">
                  {faces.map((face, index) => {
                    const score = formatSimilarity(face.similarity);
                    const isAccepted = face.matched && face.liveness?.status === 'live';
                    return (
                      <li key={`${face.name}-${index}`} className="rounded-md border border-border-subtle p-sm">
                        <p className="flex items-center gap-xs text-body-sm font-medium">
                          {isAccepted ? <CheckCircle2 className="h-4 w-4 text-status-success" aria-hidden="true" /> : <Camera className="h-4 w-4 text-on-surface-muted" aria-hidden="true" />}
                          {face.matched ? face.name : face.roster_status === 'not_in_class' ? 'Registered student — not in this class' : 'Unknown — no registered match'}
                        </p>
                        {face.roster_status === 'not_in_class' && <p className="mt-xs text-caption text-status-warning">Recognized as registered, but not on this class roster. Not marked; the name is not shown.</p>}
                        {score && <p className="mt-xs text-caption text-on-surface-muted">Similarity score {score} {face.matched || face.roster_status === 'not_in_class' ? '(meets threshold)' : '(below threshold)'}</p>}
                        <LivenessStatus liveness={face.liveness} />
                        <TemporalLivenessIndicator liveness={face.liveness} />
                      </li>
                    );
                  })}
                </ul>
              ) : <p className="mt-sm text-body-sm text-on-surface-muted">{scanning ? 'Analyzing the current frame…' : 'No face detected yet.'}</p>}
            </section>
          </div>
        </div>
        <p className="text-caption text-on-surface-muted">Frames are processed transiently and never stored. Only accepted live matches on this class roster are recorded as camera evidence. Press Escape to close.</p>
      </div>
      <canvas ref={canvasRef} className="hidden" />
    </section>
  );
}
