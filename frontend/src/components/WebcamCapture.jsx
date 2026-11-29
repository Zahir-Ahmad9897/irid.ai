import React, { useState } from 'react';
import { Camera, X } from 'lucide-react';
import { useCamera } from '../hooks/useCamera.js';

/**
 * Test option: capture a still frame from the local webcam as a JPEG File.
 * The frame stays in memory and is handed to the caller like an uploaded file.
 */
export default function WebcamCapture({ onCapture, label = 'Use webcam', multiple = false }) {
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(0);
  const { videoRef, devices, deviceId, status, error, start, stop } = useCamera();

  const openCamera = () => { setOpen(true); setCount(0); start(); };
  const close = () => { stop(); setOpen(false); };

  const capture = () => {
    const video = videoRef.current;
    if (!video?.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    canvas.toBlob((blob) => {
      if (!blob) return;
      onCapture(new File([blob], `webcam-${Date.now()}.jpg`, { type: 'image/jpeg' }));
      setCount((n) => n + 1);
      if (!multiple) close();
    }, 'image/jpeg', 0.92);
  };

  if (!open) {
    return (
      <button type="button" onClick={openCamera} className="inline-flex min-h-[44px] items-center gap-xs rounded-lg border border-border-subtle bg-surface-elevated px-md text-body-sm font-semibold hover:bg-surface-hover">
        <Camera className="h-4 w-4" aria-hidden="true" />{label}
      </button>
    );
  }

  return (
    <div className="space-y-sm rounded-xl border border-border-subtle bg-surface-base p-sm" role="group" aria-label="Webcam capture">
      {status === 'error' && <p role="alert" className="text-body-sm text-status-error">{error}</p>}
      {status === 'requesting' && <p role="status" className="text-body-sm">Starting camera…</p>}
      {status === 'active' && <video ref={videoRef} autoPlay playsInline muted className="max-h-[360px] w-full rounded-lg bg-black object-contain" aria-label="Webcam preview" />}
      <div className="flex flex-wrap items-center gap-sm">
        {devices.length > 1 && (
          <select aria-label="Camera device" className="input-flat min-h-[44px] rounded-lg px-sm" value={deviceId || ''} onChange={(e) => start(e.target.value)}>
            {devices.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Camera ${i + 1}`}</option>)}
          </select>
        )}
        <button type="button" onClick={capture} disabled={status !== 'active'} className="inline-flex min-h-[44px] items-center gap-xs rounded-lg bg-primary px-md text-body-sm font-semibold text-on-primary disabled:opacity-50">
          <Camera className="h-4 w-4" aria-hidden="true" />Capture
        </button>
        <button type="button" onClick={close} className="inline-flex min-h-[44px] items-center gap-xs rounded-lg border border-border-subtle px-md text-body-sm">
          <X className="h-4 w-4" aria-hidden="true" />{multiple && count ? 'Done' : 'Cancel'}
        </button>
        {multiple && count > 0 && <span role="status" className="text-caption text-on-surface-muted">{count} captured</span>}
      </div>
    </div>
  );
}
