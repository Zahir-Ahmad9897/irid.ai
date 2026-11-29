import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Video, VideoOff, Settings, CheckCircle2, XCircle, Camera, Loader2 } from 'lucide-react';
import { useCamera } from '../hooks/useCamera.js';
import { recognizeFaces } from '../api.js';
import BoundingBoxOverlay from '../components/BoundingBoxOverlay.jsx';
import LivenessStatus from '../components/LivenessStatus.jsx';
import { BiometricRecoveryPanel, TemporalLivenessIndicator } from '../components/BiometricFeedback.jsx';
import DeviceSettingsModal from '../components/DeviceSettingsModal.jsx';
import { useToast } from '../components/ui.jsx';
import { managementApi } from '../management-api.js';
import { browserSecurityCameras, quickBrowserCameraInput } from '../lib/liveCamera.js';

// Three temporal PAD samples now take roughly 0.6s plus inference/network time
// instead of imposing an avoidable 1.8s client-side wait. Requests never
// overlap, so a slower backend still provides natural backpressure.
const PAD_SAMPLE_INTERVAL_MS = 300;
const MATCH_COLOR = 'var(--status-success)';
const UNKNOWN_COLOR = 'var(--status-warning)';

export default function LivePage() {
  const toast = useToast();
  const { videoRef, devices, deviceId, setDeviceId, status, error, start, stop } = useCamera();
  const canvasRef = useRef(null);
  const scanTimer = useRef(null);
  const streamIdRef = useRef(null);
  const scanInFlightRef = useRef(false);

  const [deviceModalOpen, setDeviceModalOpen] = useState(false);
  const [cameraLoadError, setCameraLoadError] = useState('');
  const [rawFaces, setRawFaces] = useState([]); // faces as last returned by backend (with similarity)
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState(null);
  const [videoDims, setVideoDims] = useState({ w: 0, h: 0 });
  const [configuredCameras, setConfiguredCameras] = useState([]);
  const [selectedCameraId, setSelectedCameraId] = useState('');
  const [cameraCatalog, setCameraCatalog] = useState(null);
  const [cameraLoading, setCameraLoading] = useState(true);
  const [cameraRegistering, setCameraRegistering] = useState(false);

  const loadCameras = useCallback(async () => {
    setCameraLoading(true);
    setCameraLoadError('');
    try {
      const data = await managementApi.listCameras();
      const cameras = browserSecurityCameras(data.cameras);
      setCameraCatalog(data);
      setConfiguredCameras(cameras);
      setSelectedCameraId((current) => cameras.some((camera) => camera.id === current) ? current : cameras[0]?.id || '');
      return data;
    } catch (cause) {
      setCameraLoadError(cause.message || 'Camera configuration could not be loaded.');
      return null;
    } finally {
      setCameraLoading(false);
    }
  }, []);

  useEffect(() => { loadCameras(); }, [loadCameras]);

  useEffect(() => {
    if (!selectedCameraId) {
      stop();
      return undefined;
    }
    start(deviceId);
    return () => {
      stop();
      if (scanTimer.current) clearInterval(scanTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCameraId]);

  const registerBrowserCamera = async () => {
    const input = quickBrowserCameraInput(cameraCatalog);
    if (!input) return;
    setCameraRegistering(true);
    setScanError(null);
    try {
      await managementApi.createCamera(input);
      await loadCameras();
      toast.success('Browser camera registered. Recognition is starting.');
    } catch (cause) {
      setScanError(cause.message || 'The browser camera could not be registered.');
    } finally {
      setCameraRegistering(false);
    }
  };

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
            0.4,
            { mode: 'video', streamId: streamIdRef.current, cameraId: selectedCameraId }
          );
          if (!cancelled) {
            setVideoDims(coordinateSpace);
            setRawFaces(data.predictions);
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

  const faces = rawFaces;

  const matchCount = faces.filter((f) => f.matched).length;

  useEffect(() => {
    if (status !== 'active') setRawFaces([]);
  }, [status]);

  return (
    <div className="max-w-5xl">
      <div className="flex flex-col gap-md border-b border-border-subtle pb-lg mb-lg sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-label-sm uppercase tracking-wider text-on-surface-muted">Security / Camera check-in</p>
          <h1 className="text-headline-lg text-on-surface">Camera check-in</h1>
          <p className="mt-xs text-body-sm text-on-surface-variant">
            Step 1: choose a camera. Step 2: start the feed. Step 3: review each match and its similarity score.
          </p>
        </div>
      </div>

      <div className="mb-md flex flex-col gap-sm sm:flex-row sm:items-end">
      <label className="block flex-1 text-label-md text-on-surface">Recognition camera
        <select disabled={cameraLoading} className="mt-xs w-full sm:max-w-md min-h-[44px] px-md rounded-md input-flat text-body-md disabled:opacity-60" value={selectedCameraId} onChange={(event)=>setSelectedCameraId(event.target.value)}>
          <option value="">{cameraLoading ? 'Loading cameras…' : 'Select an enabled camera…'}</option>{configuredCameras.map((camera)=><option key={camera.id} value={camera.id}>{camera.name} — {camera.location} ({camera.purpose})</option>)}
        </select>
      </label>
      <button type="button" onClick={() => setDeviceModalOpen(true)} disabled={!selectedCameraId}
        className="inline-flex min-h-[44px] shrink-0 items-center gap-sm rounded-lg border border-border-subtle px-md text-body-sm font-medium text-on-surface hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-60">
        <Settings className="h-4 w-4" aria-hidden="true" />Camera settings
      </button>
      </div>
      {cameraLoadError && <p role="alert" className="mb-md rounded-lg border border-status-error-border bg-status-error-bg p-md text-body-sm text-status-error">Camera list unavailable: {cameraLoadError}</p>}
      {!cameraLoading && !configuredCameras.length && !cameraLoadError && (
        <div role="status" className="mb-md flex flex-col gap-sm rounded-md border border-status-warning/40 bg-status-warning/5 p-md sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-body-sm font-medium text-on-surface">A camera record is required before live recognition can start.</p>
            <p className="mt-xs text-caption text-on-surface-muted">This links each recognition event to an authorized department and camera. RTSP, HTTP and SDK cameras use their deployment adapters.</p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-sm">
            {quickBrowserCameraInput(cameraCatalog) && (
              <button type="button" onClick={registerBrowserCamera} disabled={cameraRegistering} className="btn-primary inline-flex min-h-[44px] items-center gap-sm rounded-md px-md text-body-sm disabled:opacity-60">
                {cameraRegistering ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Camera aria-hidden="true" className="h-4 w-4" />}
                {cameraRegistering ? 'Registering…' : 'Register this browser camera'}
              </button>
            )}
            <Link to="/administration" className="inline-flex min-h-[44px] items-center rounded-md border border-border-subtle px-md text-body-sm font-medium text-on-surface hover:bg-surface-hover">Open camera administration</Link>
          </div>
        </div>
      )}

      <div role="status" className="mb-md flex flex-wrap items-center gap-sm text-body-sm text-on-surface-variant">
        <span className={`h-2 w-2 rounded-full ${status === 'active' ? 'bg-status-success' : 'bg-on-surface-muted'}`} aria-hidden="true" />
        {status === 'active' ? 'Camera on · frames sent for recognition' : 'Camera off · no frames sent'}
        {status === 'active' && <button type="button" onClick={stop} className="ml-auto min-h-[40px] rounded-md border border-border-subtle px-md font-medium text-on-surface hover:bg-surface-hover">Stop camera</button>}
      </div>
      <div className="grid gap-lg lg:grid-cols-3">
        <div className="lg:col-span-2 flat-card p-lg space-y-lg">
          <div className="relative rounded-xl overflow-hidden border border-border-subtle bg-surface-base aspect-video flex items-center justify-center">
            {!selectedCameraId ? (
              <div className="flex flex-col items-center gap-sm p-lg text-center text-on-surface-muted">
                <VideoOff className="h-8 w-8" aria-hidden="true" />
                <p className="text-body-sm">Register or select an enabled browser camera to begin.</p>
              </div>
            ) : status === 'active' ? (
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

          <p className="text-caption text-on-surface-muted">Match decisions use the server-controlled, deployment-calibrated policy. Operators cannot lower it from this screen.</p>
        </div>

        {/* Results panel */}
        <div className="flat-card p-lg h-fit">
          <div className="flex items-center justify-between mb-md">
            <h2 className="text-label-md text-on-surface">Detections</h2>
            <span className="text-caption text-on-surface-muted">{status === 'active' ? `${matchCount} matched` : 'Waiting for camera'}</span>
          </div>
          {scanError ? (
            <BiometricRecoveryPanel message={scanError} onRetry={() => setScanError(null)} />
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
                      <p className="text-caption text-on-surface-muted">Similarity score {(face.similarity * 100).toFixed(1)}% · judged against the server-set acceptance threshold</p>
                    )}
                    <LivenessStatus liveness={face.liveness} />
                    <TemporalLivenessIndicator liveness={face.liveness} />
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
