import React, { useState } from 'react';
import { Ban, Plus, Wifi, WifiOff } from 'lucide-react';
import { Badge, Button, EmptyState, Feedback, Table } from '../ledger.jsx';
import { ConfirmModal, SkeletonRow, useToast } from '../ui.jsx';
import { edgeApi } from '../../edge-api.js';
import { formatScore } from '../../lib/edgeEvents.js';
import EdgePolicyDialog from './EdgePolicyDialog.jsx';
import EdgeRegisterDialog from './EdgeRegisterDialog.jsx';
import { EventTime } from './EdgeShared.jsx';

function DeviceStatus({ device }) {
  if (device.revoked_at) return <Badge tone="error" icon={Ban}>Revoked</Badge>;
  if (!device.enabled) return <Badge tone="neutral" icon={Ban}>Disabled</Badge>;
  return device.online
    ? <Badge tone="success" icon={Wifi}>Online</Badge>
    : <Badge tone="neutral" icon={WifiOff}>Offline</Badge>;
}

function number(value, digits = 1, suffix = '') {
  return typeof value === 'number' && Number.isFinite(value) ? `${value.toFixed(digits)}${suffix}` : '—';
}

function PolicySummary({ device }) {
  if (device.t_high === null || device.t_high === undefined) {
    return <span className="text-on-surface-muted">Default policy</span>;
  }
  return (
    <span className="grid gap-xs">
      <span className="ledger-measure">match {formatScore(device.t_high)} · review {formatScore(device.t_low)} · margin {formatScore(device.margin)}</span>
      <span className="flex flex-wrap gap-xs">
        {device.shadow_mode && <Badge tone="info">Shadow mode</Badge>}
        {device.restricted && <Badge tone="warning">Restricted</Badge>}
        {device.night_t_high !== null && device.night_t_high !== undefined && <Badge tone="neutral">Night profile</Badge>}
      </span>
    </span>
  );
}

/** Edge node inventory, health, registration, revocation and camera policy. */
export default function EdgeDevices({ devices, loading, error, reload }) {
  const toast = useToast();
  const [registerOpen, setRegisterOpen] = useState(false);
  const [policyDevice, setPolicyDevice] = useState(null);
  const [revokeTarget, setRevokeTarget] = useState(null);
  const [revoking, setRevoking] = useState(false);
  const [revokeError, setRevokeError] = useState('');

  const revoke = async () => {
    setRevoking(true);
    setRevokeError('');
    try {
      await edgeApi.revokeDevice(revokeTarget.id);
      toast.success(`${revokeTarget.name} was revoked. The edge node can no longer submit events.`);
      setRevokeTarget(null);
      reload();
    } catch (cause) {
      setRevokeError(cause.message || 'The device could not be revoked.');
    } finally {
      setRevoking(false);
    }
  };

  return (
    <section aria-labelledby="edge-devices-title" className="space-y-md">
      <div className="flex flex-wrap items-end justify-between gap-md">
        <div>
          <h2 id="edge-devices-title" className="text-headline-md text-on-surface">Devices</h2>
          <p className="text-body-sm text-on-surface-variant">
            Edge nodes are Offline when no heartbeat arrived in the last 30 seconds. Health values are reported by the node.
          </p>
        </div>
        <Button variant="primary" onClick={() => setRegisterOpen(true)}><Plus aria-hidden="true" /> Register device</Button>
      </div>

      {error && (
        <Feedback tone="error">
          Devices could not be loaded: {error}{' '}
          <button type="button" className="font-semibold underline" onClick={reload}>Try again</button>
        </Feedback>
      )}
      {revokeError && !revokeTarget && <Feedback tone="error">{revokeError}</Feedback>}

      <Table caption="Edge devices" hideCaption className="ledger-stack">
        <thead>
          <tr>
            <th scope="col">Device</th>
            <th scope="col">Camera</th>
            <th scope="col">Status</th>
            <th scope="col">Last seen</th>
            <th scope="col">FPS</th>
            <th scope="col">Temperature</th>
            <th scope="col">Queue</th>
            <th scope="col">Version</th>
            <th scope="col">Last error</th>
            <th scope="col">Policy</th>
            <th scope="col"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {loading && !devices.length && Array.from({ length: 3 }).map((_, index) => <SkeletonRow key={index} cols={11} />)}
          {!loading && !error && !devices.length && (
            <tr>
              <td colSpan={11}>
                <EmptyState title="No edge devices registered"
                  description="Register a device for an entrance, interior, exit or attendance camera to start receiving edge recognition events."
                  action={<Button variant="secondary" onClick={() => setRegisterOpen(true)}>Register device</Button>} />
              </td>
            </tr>
          )}
          {devices.map((device) => {
            const health = device.health || {};
            const active = device.enabled && !device.revoked_at;
            return (
              <tr key={device.id}>
                <td data-label="Device"><span className="block font-semibold [overflow-wrap:anywhere]">{device.name}</span></td>
                <td data-label="Camera">
                  <span className="block">{device.camera_name}</span>
                  <span className="block text-caption capitalize text-on-surface-muted">{device.camera_purpose}</span>
                </td>
                <td data-label="Status"><DeviceStatus device={device} /></td>
                <td data-label="Last seen">{device.last_seen_at ? <EventTime value={device.last_seen_at} withDate /> : <span className="text-on-surface-muted">Never</span>}</td>
                <td data-label="FPS" className="ledger-measure">{number(health.fps)}</td>
                <td data-label="Temperature" className="ledger-measure">{number(health.temperature_c, 1, ' °C')}</td>
                <td data-label="Queue" className="ledger-measure">{Number.isInteger(health.queue_depth) ? health.queue_depth : '—'}</td>
                <td data-label="Version" className="ledger-measure">{health.version || '—'}</td>
                <td data-label="Last error" className="max-w-[16rem] whitespace-normal [overflow-wrap:anywhere]">
                  {health.last_error ? <span className="text-status-error">{health.last_error}</span> : <span className="text-on-surface-muted">None</span>}
                </td>
                <td data-label="Policy" className="whitespace-normal"><PolicySummary device={device} /></td>
                <td data-label="Actions">
                  {active ? (
                    <span className="flex flex-wrap gap-xs">
                      <Button variant="secondary" onClick={() => setPolicyDevice(device)} aria-label={`Edit policy for ${device.camera_name}`}>Edit policy</Button>
                      <Button variant="quiet" onClick={() => { setRevokeError(''); setRevokeTarget(device); }} aria-label={`Revoke ${device.name}`}>Revoke</Button>
                    </span>
                  ) : <span className="text-on-surface-muted">No actions</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </Table>

      <EdgeRegisterDialog open={registerOpen} devices={devices} onClose={() => setRegisterOpen(false)} onRegistered={reload} />
      <EdgePolicyDialog device={policyDevice} onClose={() => setPolicyDevice(null)}
        onSaved={(message) => { toast.success(message); setPolicyDevice(null); reload(); }} />
      <ConfirmModal
        open={Boolean(revokeTarget)}
        onClose={() => { if (!revoking) setRevokeTarget(null); }}
        onConfirm={revoke}
        busy={revoking}
        title="Revoke edge device?"
        confirmLabel="Revoke device"
        message={revokeTarget ? `${revokeTarget.name} on ${revokeTarget.camera_name} will be rejected immediately. This cannot be undone; register a new device to resume edge recognition on this camera.${revokeError ? ` ${revokeError}` : ''}` : ''}
      />
    </section>
  );
}
