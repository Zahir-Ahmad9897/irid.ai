import React, { useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, Loader2, VideoOff, X } from 'lucide-react';
import { useCamera } from '../hooks/useCamera.js';
import { recognizeAttendanceFaces } from '../api.js';
import BoundingBoxOverlay from './BoundingBoxOverlay.jsx';
import LivenessStatus from './LivenessStatus.jsx';
import { BiometricRecoveryPanel, TemporalLivenessIndicator } from './BiometricFeedback.jsx';

const INTERVAL_MS = 900;

export default function AttendanceWebcamPanel({ sessionId, courseTitle, onClose }) {
  const { videoRef, status, error, start, stop } = useCamera();
  const canvasRef = useRef(null); const busyRef = useRef(false);
  const streamIdRef = useRef(crypto.randomUUID().replaceAll('-', ''));
  const [faces, setFaces] = useState([]); const [dims, setDims] = useState({ w: 0, h: 0 }); const [scanError, setScanError] = useState(''); const [scanning, setScanning] = useState(false);
  useEffect(() => { start(); return stop; }, [start, stop]);
  useEffect(() => {
    const closeOnEscape = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);
  useEffect(() => {
    if (status !== 'active') return undefined;
    let cancelled = false;
    const scan = () => {
      const video = videoRef.current; const canvas = canvasRef.current;
      if (cancelled || busyRef.current || !video || !canvas || video.readyState < 2) return;
      canvas.width = video.videoWidth; canvas.height = video.videoHeight; canvas.getContext('2d').drawImage(video, 0, 0); busyRef.current = true; setScanning(true);
      canvas.toBlob(async (blob) => { try { if (!blob) return; const result = await recognizeAttendanceFaces(blob, sessionId, streamIdRef.current); if (!cancelled) { setFaces(result.data.predictions); setDims(result.imageDims); setScanError(''); } } catch (cause) { if (!cancelled) setScanError(cause.message); } finally { busyRef.current = false; if (!cancelled) setScanning(false); } }, 'image/jpeg', 0.85);
    };
    scan(); const timer = setInterval(scan, INTERVAL_MS); return () => { cancelled = true; clearInterval(timer); busyRef.current = false; };
  }, [sessionId, status, videoRef]);
  return <section className="flat-card p-lg space-y-md" aria-labelledby="attendance-camera-title"><header className="flex items-start justify-between gap-md"><div><p className="text-label-md text-primary">Live attendance</p><h2 id="attendance-camera-title" className="text-headline-md">{courseTitle}</h2><p className="mt-xs text-body-sm text-on-surface-muted">Webcam frames are processed transiently. Only accepted live matches on this class roster are marked present. Press Escape to close.</p></div><button type="button" onClick={onClose} className="grid min-h-[44px] min-w-[44px] place-items-center rounded-md hover:bg-surface-hover" aria-label="Close attendance camera"><X aria-hidden="true" /></button></header>
    {(error || scanError) && <BiometricRecoveryPanel message={error || scanError} onRetry={() => { setScanError(''); if (status !== 'active') start(); }} />}
    <div className="grid gap-lg lg:grid-cols-3"><div className="relative aspect-video overflow-hidden rounded-lg border border-border-subtle bg-surface-base lg:col-span-2">{status === 'active' ? <><video ref={videoRef} muted playsInline className="h-full w-full object-contain" /><BoundingBoxOverlay faces={faces} imageDims={dims} matchColor="var(--status-success)" unknownColor="var(--status-error)" />{scanning && <span role="status" className="absolute right-3 top-3 inline-flex items-center gap-xs rounded-full bg-surface-elevated/90 px-sm py-1 text-caption text-on-surface"><Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />Analyzing frame…</span>}</> : <div className="grid h-full place-items-center p-lg text-center text-on-surface-muted">{status === 'requesting' ? <Loader2 className="h-7 w-7 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <div><VideoOff className="mx-auto h-7 w-7" aria-hidden="true" /><p className="mt-sm text-body-sm">Camera is unavailable.</p><button type="button" onClick={() => start()} className="btn-primary mt-md min-h-[40px] rounded-md px-md">Retry webcam</button></div>}</div>}</div><div aria-live="polite" aria-busy={scanning}><h3 className="text-label-md">Current detections</h3>{faces.length ? <ul className="mt-sm space-y-sm">{faces.map((face, index) => <li key={`${face.name}-${index}`} className="rounded-md border border-border-subtle p-sm"><p className="flex items-center gap-xs text-body-sm font-medium">{face.matched && face.liveness?.status === 'live' ? <CheckCircle2 className="h-4 w-4 text-status-success" aria-hidden="true" /> : <Camera className="h-4 w-4 text-on-surface-muted" aria-hidden="true" />}{face.matched ? face.name : 'Unknown face'}</p>{typeof face.similarity === 'number' && <p className="mt-xs text-caption text-on-surface-muted">{(face.similarity * 100).toFixed(1)}% similarity</p>}<LivenessStatus liveness={face.liveness} /><TemporalLivenessIndicator liveness={face.liveness} /></li>)}</ul> : <p className="mt-sm text-body-sm text-on-surface-muted">{scanning ? 'Analyzing the current frame…' : 'No face detected yet.'}</p>}</div></div><canvas ref={canvasRef} className="hidden" />
  </section>;
}
