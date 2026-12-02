import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Manages a getUserMedia video stream: device enumeration, start/stop,
 * device switching, and permission/error surfacing.
 *
 * @returns {{
 *   videoRef: React.RefObject<HTMLVideoElement>,
 *   devices: MediaDeviceInfo[],
 *   deviceId: string|null,
 *   setDeviceId: (id:string) => void,
 *   status: 'idle'|'requesting'|'active'|'error',
 *   error: string|null,
 *   start: () => Promise<void>,
 *   stop: () => void,
 * }}
 */
/** An actionable message for a getUserMedia failure (the browser often gives none). */
export function cameraErrorMessage(err) {
  if (err?.name === 'NotReadableError' || err?.name === 'TrackStartError') {
    return 'The camera is busy or blocked. Close other apps or browser tabs that use it (Camera app, Teams, Zoom, another SSMS tab), check Windows Settings → Privacy → Camera, then retry.';
  }
  if (err?.name === 'OverconstrainedError') return 'This camera does not support the requested mode. Choose another camera and retry.';
  if (err?.name === 'SecurityError') return 'Camera access needs a secure page (https or localhost).';
  if (err?.name === 'AbortError') return 'The camera stopped while starting. Retry, or reconnect the camera.';
  return err?.message || 'Could not start the camera. Retry, or check that no other app is using it.';
}

export function useCamera() {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const requestGenerationRef = useRef(0);
  const mountedRef = useRef(true);
  const [devices, setDevices] = useState([]);
  const [deviceId, setDeviceId] = useState(null);
  const [status, setStatus] = useState('idle');
  const [error, setError] = useState(null);

  const refreshDevices = useCallback(async () => {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      setDevices(all.filter((d) => d.kind === 'videoinput'));
    } catch {
      // Device labels may be empty until permission is granted; ignore.
    }
  }, []);

  const stop = useCallback(() => {
    // Invalidate an in-flight getUserMedia request so a stream that resolves
    // after the camera UI closes is released instead of being left active.
    requestGenerationRef.current += 1;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setStatus('idle');
  }, []);

  const start = useCallback(
    async (requestedDeviceId) => {
      // Only a real device id counts; a click event passed by onClick={start} must not.
      const preferredDeviceId = typeof requestedDeviceId === 'string' && requestedDeviceId ? requestedDeviceId : null;
      if (!navigator.mediaDevices?.getUserMedia) {
        setStatus('error');
        setError('This browser does not support camera access.');
        return;
      }
      setStatus('requesting');
      setError(null);
      try {
        stop();
        const requestGeneration = requestGenerationRef.current;
        const constraints = {
          video: preferredDeviceId
            ? { deviceId: { exact: preferredDeviceId } }
            : { facingMode: 'user' },
          audio: false,
        };
        let stream;
        try {
          stream = await navigator.mediaDevices.getUserMedia(constraints);
        } catch (first) {
          // Some laptop webcams reject facingMode; retry once with any camera.
          if (preferredDeviceId || !['OverconstrainedError', 'NotReadableError', 'AbortError'].includes(first?.name)) throw first;
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        }
        if (!mountedRef.current || requestGeneration !== requestGenerationRef.current) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        const track = stream.getVideoTracks()[0];
        if (track) setDeviceId(track.getSettings().deviceId || preferredDeviceId || null);
        // Don't attach to videoRef.current here — the <video> element only
        // renders once status === 'active', so it may not exist in the DOM
        // yet at this point. Attaching happens in the effect below, which
        // runs after React has committed the <video> element to the DOM.
        setStatus('active');
        await refreshDevices();
      } catch (err) {
        setStatus('error');
        if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
          setError('Camera access was denied. Allow permission in your browser settings.');
        } else if (err.name === 'NotFoundError') {
          setError('No camera device was found.');
        } else {
          setError(cameraErrorMessage(err));
        }
      }
    },
    [refreshDevices, stop]
  );

  // Attach the active stream to the <video> element once it exists in the
  // DOM. This runs after every render where status is 'active', so it
  // covers both the "video mounts after start() resolves" race and any
  // later remounts of the element.
  useEffect(() => {
    if (status === 'active' && streamRef.current && videoRef.current) {
      if (videoRef.current.srcObject !== streamRef.current) {
        videoRef.current.srcObject = streamRef.current;
      }
      videoRef.current.play().catch(() => { });
    }
  }, [status]);

  useEffect(() => {
    mountedRef.current = true;
    refreshDevices();
    navigator.mediaDevices?.addEventListener?.('devicechange', refreshDevices);
    return () => {
      mountedRef.current = false;
      navigator.mediaDevices?.removeEventListener?.('devicechange', refreshDevices);
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { videoRef, devices, deviceId, setDeviceId, status, error, start, stop };
}
