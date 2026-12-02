import React, { useEffect } from 'react';
import { Camera, CheckCircle2, Loader2, VideoOff, X } from 'lucide-react';
import { useCamera } from '../hooks/useCamera.js';

export default function WebcamPreflight({ onConfirm, onClose }) {
  const { videoRef, status, error, start, stop } = useCamera();
  useEffect(() => { start(); return stop; }, [start, stop]);
  useEffect(() => {
    const closeOnEscape = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);

  return <section className="rounded-lg border border-border-subtle bg-surface-base p-md space-y-md" aria-labelledby="webcam-test-title">
    <header className="flex items-start justify-between gap-md"><div><h3 id="webcam-test-title" className="text-label-lg">Test this webcam</h3><p className="mt-xs text-body-sm text-on-surface-muted">The preview stays in your browser. Confirm only when you can see a clear live image.</p></div><button type="button" onClick={onClose} className="grid min-h-[44px] min-w-[44px] place-items-center rounded-md hover:bg-surface-hover" aria-label="Close webcam test"><X aria-hidden="true" /></button></header>
    <div className="relative aspect-video overflow-hidden rounded-md border border-border-subtle bg-surface-elevated">
      {status === 'active' ? <video ref={videoRef} autoPlay muted playsInline className="h-full w-full object-contain" /> : <div className="grid h-full place-items-center p-md text-center text-on-surface-muted">{status === 'requesting' ? <Loader2 className="h-7 w-7 animate-spin motion-reduce:animate-none" aria-label="Requesting webcam" /> : <div><VideoOff className="mx-auto h-7 w-7" aria-hidden="true" /><p className="mt-sm text-body-sm">{error || 'No working webcam was detected.'}</p><button type="button" onClick={() => start()} className="btn-secondary mt-md min-h-[40px] rounded-md px-md">Retry webcam</button></div>}</div>}
    </div>
    <div className="flex flex-wrap gap-sm"><button type="button" disabled={status !== 'active'} onClick={() => { stop(); onConfirm(); }} className="btn-primary min-h-[44px] rounded-md px-lg inline-flex items-center gap-sm disabled:opacity-50"><CheckCircle2 className="h-4 w-4" aria-hidden="true" />Webcam works — start class</button><button type="button" onClick={onClose} className="btn-secondary min-h-[44px] rounded-md px-lg">Cancel</button></div>
    <p role="status" className="text-body-sm text-on-surface-muted inline-flex items-center gap-xs"><Camera className="h-4 w-4" aria-hidden="true" />{status === 'active' ? 'Webcam is ready.' : 'Attendance will not start until the webcam test succeeds.'}</p>
  </section>;
}
