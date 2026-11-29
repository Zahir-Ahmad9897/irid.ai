import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, Copy } from 'lucide-react';
import { Button, Feedback, Field, Select } from '../ledger.jsx';
import { Dialog } from '../ui.jsx';
import { edgeApi } from '../../edge-api.js';
import { managementApi } from '../../management-api.js';
import { edgeEligibleCameras } from '../../lib/edgeEvents.js';

const PURPOSE_LABELS = { entrance: 'Entrance', interior: 'Interior', exit: 'Exit', attendance: 'Attendance' };

/**
 * Register an edge node for one camera. The device secret is returned once by
 * the server; it lives only in this component's state while the dialog is
 * open and is discarded on close. It is never written to browser storage.
 */
export default function EdgeRegisterDialog({ open, devices, onClose, onRegistered }) {
  const [cameras, setCameras] = useState({ loading: true, error: '', items: [] });
  const [cameraId, setCameraId] = useState('');
  const [name, setName] = useState('');
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState('');
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState(null); // one-time credential, cleared on close
  const [copyState, setCopyState] = useState('');
  const credentialRef = useRef(null);

  const activeCameraIds = new Set((devices || []).filter((device) => device.enabled && !device.revoked_at).map((device) => device.camera_id));

  useEffect(() => {
    if (!open) return undefined;
    let active = true;
    setCameras({ loading: true, error: '', items: [] });
    managementApi.listCameras()
      .then((data) => { if (active) setCameras({ loading: false, error: '', items: edgeEligibleCameras(data.cameras || []) }); })
      .catch((error) => { if (active) setCameras({ loading: false, error: error.message || 'Cameras could not be loaded.', items: [] }); });
    return () => { active = false; };
  }, [open]);

  const close = () => {
    if (busy) return;
    // Drop the one-time secret from memory as soon as the dialog closes.
    setIssued(null);
    setCopyState('');
    setCameraId('');
    setName('');
    setErrors({});
    setServerError('');
    onClose();
  };

  const submit = async (event) => {
    event.preventDefault();
    const nextErrors = {};
    if (!cameraId) nextErrors.cameraId = 'Choose the camera this edge node serves.';
    if (!name.trim()) nextErrors.name = 'Enter a device name, e.g. “Main gate node 1”.';
    else if (name.trim().length > 100) nextErrors.name = 'Use 100 characters or fewer.';
    setErrors(nextErrors);
    setServerError('');
    if (Object.keys(nextErrors).length) return;
    setBusy(true);
    try {
      const result = await edgeApi.registerDevice(cameraId, name.trim());
      setIssued({ deviceId: result.device_id, name: result.name, authorization: result.authorization });
      onRegistered?.();
      requestAnimationFrame(() => credentialRef.current?.focus());
    } catch (error) {
      setServerError(error.message || 'The device could not be registered.');
    } finally {
      setBusy(false);
    }
  };

  const copyCredential = async () => {
    if (!issued) return;
    try {
      await navigator.clipboard.writeText(issued.authorization);
      setCopyState('copied');
    } catch {
      credentialRef.current?.select();
      setCopyState('manual');
    }
  };

  const formId = 'edge-register-form';
  return (
    <Dialog
      open={open}
      onClose={close}
      title={issued ? 'Device registered — store the credential now' : 'Register edge device'}
      size="lg"
      footer={issued ? (
        <Button variant="primary" onClick={close}>I have stored the credential</Button>
      ) : (
        <>
          <Button variant="secondary" disabled={busy} onClick={close}>Cancel</Button>
          <Button variant="primary" type="submit" form={formId} busy={busy}>Register device</Button>
        </>
      )}
    >
      {issued ? (
        <div className="space-y-md">
          <div className="ledger-feedback ledger-tone--warning" role="alert">
            <AlertTriangle aria-hidden="true" />
            <p>
              This credential is shown <strong>only once</strong>. It cannot be displayed again after you close this dialog.
              Store it in the edge node configuration now. If it is lost, revoke this device and register a new one.
            </p>
          </div>
          <dl className="grid gap-xs text-body-sm">
            <dt className="text-caption text-on-surface-muted">Device</dt>
            <dd className="font-semibold [overflow-wrap:anywhere]">{issued.name}</dd>
            <dt className="text-caption text-on-surface-muted">Device ID</dt>
            <dd className="ledger-measure [overflow-wrap:anywhere]">{issued.deviceId}</dd>
          </dl>
          <div className="ledger-field">
            <label htmlFor="edge-device-credential">Authorization header value</label>
            <textarea id="edge-device-credential" ref={credentialRef} readOnly rows={3} value={issued.authorization}
              spellCheck={false} autoComplete="off" aria-describedby="edge-device-credential-hint"
              className="ledger-control font-mono [overflow-wrap:anywhere]" onFocus={(event) => event.target.select()} />
            <span id="edge-device-credential-hint" className="ledger-hint">Send as the HTTP Authorization header from the edge node. Treat it like a password.</span>
          </div>
          <div className="flex flex-wrap items-center gap-sm">
            <Button variant="secondary" onClick={copyCredential}>
              {copyState === 'copied' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
              {copyState === 'copied' ? 'Copied' : 'Copy credential'}
            </Button>
            <span role="status" className="text-caption text-on-surface-muted">
              {copyState === 'copied' ? 'Credential copied to the clipboard.' : copyState === 'manual' ? 'Clipboard unavailable — the text is selected; press Ctrl+C to copy.' : ''}
            </span>
          </div>
        </div>
      ) : (
        <form id={formId} noValidate onSubmit={submit} className="space-y-md">
          <p className="text-body-sm text-on-surface-variant">
            One active edge node per camera. The node sends aligned face crops for transient processing; images are not stored.
          </p>
          {cameras.error && <Feedback tone="error">{cameras.error}</Feedback>}
          <Select label="Camera" required value={cameraId} error={errors.cameraId} disabled={busy || cameras.loading}
            hint={cameras.loading ? 'Loading cameras…' : !cameras.items.length && !cameras.error
              ? 'No enabled entrance, interior, exit or attendance cameras. Add one under Administration → Cameras.'
              : 'Enabled entrance, interior, exit and attendance cameras in your scope.'}
            onChange={(event) => setCameraId(event.target.value)}>
            <option value="">Choose a camera</option>
            {cameras.items.map((camera) => (
              <option key={camera.id} value={camera.id} disabled={activeCameraIds.has(camera.id)}>
                {camera.name} · {PURPOSE_LABELS[camera.purpose] || camera.purpose}{camera.location ? ` · ${camera.location}` : ''}
                {activeCameraIds.has(camera.id) ? ' (active device — revoke first)' : ''}
              </option>
            ))}
          </Select>
          <Field label="Device name" required maxLength={100} value={name} error={errors.name} disabled={busy}
            autoComplete="off" onChange={(event) => setName(event.target.value)} />
          {serverError && <Feedback tone="error">{serverError}</Feedback>}
        </form>
      )}
    </Dialog>
  );
}
