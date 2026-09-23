import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Video, VideoOff, Settings, CheckCircle2, XCircle } from 'lucide-react';
import { useCamera } from '../hooks/useCamera.js';
import { useUndoRedo } from '../hooks/useUndoRedo.js';
import { recognizeFaces } from '../api.js';
import BoundingBoxOverlay from '../components/BoundingBoxOverlay.jsx';
import LivenessStatus from '../components/LivenessStatus.jsx';
import DeviceSettingsModal from '../components/DeviceSettingsModal.jsx';
import { useToast } from '../components/ui.jsx';
import { managementApi } from '../management-api.js';

const PAD_SAMPLE_INTERVAL_MS = 900;
const MATCH_COLOR = 'var(--status-success)';
const UNKNOWN_COLOR = 'var(--status-warning)';

export default function LivePage() {
  const toast = useToast();
  const { videoRef, devices, deviceId, setDeviceId, status, error, start, stop } = useCamera();
  const canvasRef = useRef(null);
  const scanTimer = useRef(null);
  const streamIdRef = useRef(null);
  const thresholdRef = useRef(0.45);
  const scanInFlightRef = useRef(false);

  const [deviceModalOpen, setDeviceModalOpen] = useState(false);
  const [cameraLoadError, setCameraLoadError] = useState('');
  const [rawFaces, setRawFaces] = useState([]); // faces as last returned by backend (with similarity)
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState(null);
  const [videoDims, setVideoDims] = useState({ w: 0, h: 0 });
  const [configuredCameras, setConfiguredCameras] = useState([]);
  const [selectedCameraId, setSelectedCameraId] = useState('');
  const [cameraResult, setCameraResult] = useState({ purpose: null, attendanceSessionId: null });

  useEffect(() => { managementApi.listCameras().then((data) => {
    const cameras = data.cameras.filter((camera) => camera.enabled);
    setConfiguredCameras(cameras); setSelectedCameraId((current) => current || cameras[0]?.id || '');
  }).catch((cause) => setCameraLoadError(cause.message || 'Configured cameras could not be loaded.')); }, []);

  // Threshold slider gets its own undo/redo history — the requirement is a
  // general navigation/forms history hook, applied here to the control most
  // in need of "step back" (accidental drags on a security-sensitive value).
  const thresholdHistory = useUndoRedo(0.45);
  const threshold = thresholdHistory.state;

  useEffect(() => {
    thresholdRef.current = threshold;
  }, [threshold]);

  useEffect(() => () => {
    stop();
    if (scanTimer.current) clearInterval(scanTimer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Periodically capture a frame and send it for recognition.
  useEffect(() => {
    if (status !== 'active' || !selectedCameraId) return undefined;
    let cancelled = false;
    streamIdRef.current = crypto.randomUUID().replace(/-/g, '');
    setRawFaces([]);
    setScanError(null);

    const tick = async () => {
      if (cancelled || scanInFlightRef.current) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas || video.readyState < 2) {
        return;
      }

      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      setVideoDims({ w: video.videoWidth, h: video.videoHeight });
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);

      scanInFlightRef.current = true;
      canvas.toBlob(async (blob) => {
        if (!blob) {
          scanInFlightRef.current = false;
          return;
        }
        setScanning(true);
        try {
          const { data, imageDims: coordinateSpace } = await recognizeFaces(
            blob,
            thresholdRef.current,
            { mode: 'video', streamId: streamIdRef.current, cameraId: selectedCameraId }
          );
          if (!cancelled) {
            setVideoDims(coordinateSpace);
            setRawFaces(data.predictions);
            setCameraResult({ purpose: data.camera_purpose, attendanceSessionId: data.attendance_session_id });
            setScanError(null);
          }
        } catch (cause) {
          if (!cancelled) {
            setRawFaces([]);
            setScanError(cause.message || 'Identity recognition is paused.');
          }
          // Silently skip a failed frame — the live feed keeps running and
          // the next interval tick will retry.
        } finally {
          scanInFlightRef.current = false;
          if (!cancelled) setScanning(false);
        }
      }, 'image/jpeg', 0.85);
    };

    tick();
    scanTimer.current = setInterval(tick, PAD_SAMPLE_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(scanTimer.current);
      scanInFlightRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, selectedCameraId]);

  // Re-derive match/unknown in real time as the slider moves, without
  // waiting for the next network round trip.
  const faces = useMemo(
    () =>
      rawFaces.map((f) => ({
        ...f,
        matched: typeof f.similarity === 'number' ? f.similarity >= threshold : !!f.matched,
      })),
    [rawFaces, threshold]
  );

  const matchCount = faces.filter((f) => f.matched).length;

  useEffect(() => {
    if (status !== 'active') {
      setRawFaces([]);
      setCameraResult({ purpose: null, attendanceSessionId: null });
    }
  }, [status]);

  return (
    <div className="max-w-5xl animate-slide-up">
      <div className="flex flex-col gap-md border-b border-border-subtle pb-lg mb-lg sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-label-sm uppercase tracking-wider text-on-surface-muted">Security / Camera check-in</p>
          <h1 className="text-headline-lg text-on-surface">Camera check-in</h1>
          <p className="mt-xs text-body-sm text-on-surface-variant">
            Select a configured camera, then start the local video feed to check live matches.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setDeviceModalOpen(true)}
          className="shrink-0 inline-flex items-center gap-sm min-h-[44px] px-md py-2 rounded-lg border border-border-subtle text-body-sm font-medium text-on-surface hover:bg-surface-hover transition-colors"
        >
          <Settings className="w-4 h-4" />
          Camera settings
        </button>
      </div>

      <label className="block mb-md text-label-md text-on-surface">Recognition camera
        <select className="mt-xs w-full sm:max-w-md min-h-[44px] px-md rounded-md input-flat text-body-md" value={selectedCameraId} onChange={(event)=>setSelectedCameraId(event.target.value)}>
          <option value="">Select an enabled camera…</option>{configuredCameras.map((camera)=><option key={camera.id} value={camera.id}>{camera.name} — {camera.location} ({camera.purpose})</option>)}
        </select>
      </label>
      {cameraLoadError && <p role="alert" className="mb-md rounded-lg border border-status-error-border bg-status-error-bg p-md text-body-sm text-status-error">Camera list unavailable: {cameraLoadError}</p>}
      {!configuredCameras.length && !cameraLoadError && <p role="status" className="mb-md rounded-lg border border-border-subtle p-md text-body-sm text-on-surface-variant">No enabled camera is available. An administrator can add one in Academic setup.</p>}
      {cameraResult.purpose === 'attendance' && !cameraResult.attendanceSessionId && <p role="status" className="mb-md text-body-sm text-status-warning">Faces are being recognized, but attendance will not change until the teacher starts the class assigned to this camera.</p>}
      {cameraResult.purpose === 'attendance' && cameraResult.attendanceSessionId && <p role="status" className="mb-md text-body-sm text-status-success">Attendance mode is active. Accepted live matches on the current class roster are marked present.</p>}

      <div role="status" className="mb-md flex flex-wrap items-center gap-sm text-body-sm text-on-surface-variant">
        <span className={`h-2 w-2 rounded-full ${status === 'active' ? 'bg-status-success' : 'bg-on-surface-muted'}`} aria-hidden="true" />
        {status === 'active' ? 'Camera on · frames sent for recognition' : 'Camera off · no frames sent'}
        {status === 'active' && <button type="button" onClick={stop} className="ml-auto min-h-[40px] rounded-md border border-border-subtle px-md font-medium text-on-surface hover:bg-surface-hover">Stop camera</button>}
      </div>
      <div className="grid gap-lg lg:grid-cols-3">
        <div className="lg:col-span-2 flat-card p-lg space-y-lg">
          <div className="relative rounded-xl overflow-hidden border border-border-subtle bg-surface-base aspect-video flex items-center justify-center">
            {status === 'active' ? (
              <>
                <video ref={videoRef} muted playsInline className="w-full h-full object-contain" />
                <BoundingBoxOverlay faces={faces} imageDims={videoDims} matchColor={MATCH_COLOR} unknownColor={UNKNOWN_COLOR} />
                {scanning && (
                  <span className="absolute top-3 right-3 flex items-center gap-xs text-caption text-status-warning bg-surface-elevated/80 px-sm py-1 rounded-full">
                    <span className="w-1.5 h-1.5 rounded-full bg-accent-cyan animate-glow-pulse" />
                    Checking liveness
                  </span>
                )}
              </>
            ) : (
              <div className="flex flex-col items-center gap-sm text-on-surface-muted p-lg text-center">
                <VideoOff className="w-8 h-8" />
                <p className="text-body-sm">
                  {status === 'requesting' ? 'Requesting camera access…' : error || 'Camera is off.'}
                </p>
                <button
                  type="button"
                  onClick={() => start(deviceId)}
                  disabled={!selectedCameraId}
                  className="mt-sm btn-primary min-h-[40px] px-md rounded-lg text-body-sm font-medium inline-flex items-center gap-sm"
                >
                  <Video className="w-4 h-4" />
                  Start camera
                </button>
              </div>
            )}
          </div>
          <canvas ref={canvasRef} className="hidden" />

          <div className="space-y-xs">
            <div className="flex items-center justify-between">
              <label htmlFor="threshold" className="text-label-md text-on-surface">
                Similarity Threshold
              </label>
              <span className="text-body-sm font-medium text-on-surface">
                {threshold.toFixed(2)}
              </span>
            </div>
            <input
              id="threshold"
              type="range"
              min="0"
              max="1"
              step="0.01"
              value={threshold}
              onChange={(e) => thresholdHistory.set(parseFloat(e.target.value), { commit: false })}
              onMouseUp={thresholdHistory.commit}
              onTouchEnd={thresholdHistory.commit}
              className="w-full range-accent"
              aria-valuetext={`Similarity threshold ${threshold.toFixed(2)}`}
            />
            <p className="text-caption text-on-surface-muted">A match requires the similarity score to meet this threshold and the liveness check to pass.</p>
            <div className="flex items-center justify-between text-caption text-on-surface-muted">
              <span>Loose</span>
              <div className="flex gap-sm">
                <button
                  type="button"
                  onClick={thresholdHistory.undo}
                  disabled={!thresholdHistory.canUndo}
                  className="underline decoration-dotted disabled:opacity-30 disabled:no-underline"
                >
                  Undo
                </button>
                <button
                  type="button"
                  onClick={thresholdHistory.redo}
                  disabled={!thresholdHistory.canRedo}
                  className="underline decoration-dotted disabled:opacity-30 disabled:no-underline"
                >
                  Redo
                </button>
              </div>
              <span>Strict</span>
            </div>
          </div>
        </div>

        {/* Results panel */}
        <div className="flat-card p-lg h-fit">
          <div className="flex items-center justify-between mb-md">
            <h2 className="text-label-md text-on-surface">Detections</h2>
            <span className="text-caption text-on-surface-muted">{status === 'active' ? `${matchCount} matched` : 'Waiting for camera'}</span>
          </div>
          {scanError ? (
            <p role="alert" className="text-body-sm text-status-error">{scanError}</p>
          ) : faces.length === 0 ? (
            <p className="text-body-sm text-on-surface-muted">
              {status !== 'active' ? 'Start the camera to see detections.' : scanning ? 'Checking liveness…' : 'No faces in frame right now.'}
            </p>
          ) : (
            <ul className="space-y-sm">
              {faces.map((face, idx) => (
                <li key={idx} className="flex items-center justify-between gap-sm rounded-lg border border-border-subtle px-md py-sm">
                  <div className="min-w-0">
                    <p className="text-body-sm font-medium text-on-surface truncate">
                      {face.liveness?.status !== 'live'
                        ? 'Identity check blocked'
                        : face.matched ? face.name || 'Match' : 'No identity match'}
                    </p>
                    {typeof face.similarity === 'number' && (
                      <p className="text-caption text-on-surface-muted">{(face.similarity * 100).toFixed(1)}% similarity</p>
                    )}
                    <LivenessStatus liveness={face.liveness} />
                  </div>
                  {face.liveness?.status === 'live' && face.matched ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: MATCH_COLOR }} />
                  ) : face.liveness?.status === 'live' ? (
                    <XCircle className="w-4 h-4 shrink-0" style={{ color: UNKNOWN_COLOR }} />
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <DeviceSettingsModal
        open={deviceModalOpen}
        onClose={() => setDeviceModalOpen(false)}
        devices={devices}
        deviceId={deviceId}
        onSelect={(id) => {
          setDeviceId(id);
          start(id);
          setDeviceModalOpen(false);
          toast.info('Switched camera.');
        }}
        status={status}
        error={error}
        onRetry={() => start(deviceId)}
      />
    </div>
  );
}
