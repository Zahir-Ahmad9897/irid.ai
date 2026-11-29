import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PageHeader, Tabs } from '../components/ledger.jsx';
import EdgeDevices from '../components/edge/EdgeDevices.jsx';
import EdgeLiveEvents from '../components/edge/EdgeLiveEvents.jsx';
import EdgeReviewQueue from '../components/edge/EdgeReviewQueue.jsx';
import { ConnectionStatus } from '../components/edge/EdgeShared.jsx';
import { edgeApi } from '../edge-api.js';
import { useEdgeEventStream } from '../hooks/useEdgeEventStream.js';

const DEVICE_REFRESH_MS = 30_000;

function useEdgeDevices() {
  const [state, setState] = useState({ loading: true, error: '', devices: [] });
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const load = async (silent) => {
      if (!silent) setState((current) => ({ ...current, loading: true, error: '' }));
      try {
        const data = await edgeApi.listDevices({ signal: controller.signal });
        setState({ loading: false, error: '', devices: data.devices || [] });
      } catch (error) {
        if (error?.name === 'AbortError') return;
        // A failed background refresh keeps the last list but says so.
        setState((current) => ({ ...current, loading: false, error: error.message || 'Devices could not be loaded.' }));
      }
    };
    load(false);
    // Online/offline is derived from heartbeats; refresh while the page is visible.
    const timer = setInterval(() => { if (document.visibilityState === 'visible') load(true); }, DEVICE_REFRESH_MS);
    return () => { controller.abort(); clearInterval(timer); };
  }, [reloadKey]);

  const reload = useCallback(() => setReloadKey((key) => key + 1), []);
  return { ...state, reload };
}

export default function EdgeCamerasPage() {
  const listenersRef = useRef(new Set());
  const [pendingCount, setPendingCount] = useState(null);
  const dispatch = useCallback((event) => { listenersRef.current.forEach((listener) => listener(event)); }, []);
  const subscribe = useCallback((listener) => {
    listenersRef.current.add(listener);
    return () => listenersRef.current.delete(listener);
  }, []);

  const { rows, connection, mergeRows, reconnect } = useEdgeEventStream({ onEvent: dispatch });
  const devices = useEdgeDevices();

  const cameraOptions = useMemo(() => {
    const cameras = new Map();
    for (const device of devices.devices) cameras.set(device.camera_id, device.camera_name || 'Unnamed camera');
    for (const row of rows) if (row.camera_id && !cameras.has(row.camera_id)) cameras.set(row.camera_id, row.camera_name || 'Unnamed camera');
    return [...cameras].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [devices.devices, rows]);

  const onReviewed = useCallback((event) => { if (event?.event_id) mergeRows(event); }, [mergeRows]);

  return (
    <div className="max-w-7xl space-y-lg animate-slide-up">
      <PageHeader
        title="Edge cameras"
        description="Recognition decisions reported by edge nodes, the review queue for uncertain matches, and device health."
        annotation="Similarity scores are evidence for a match, not certainty. Uncertain and suspected-spoof decisions go to Review required."
        actions={<ConnectionStatus connection={connection} onReconnect={reconnect} />}
      />
      <Tabs
        label="Edge camera sections"
        defaultValue="live"
        items={[
          { value: 'live', label: 'Live events', panel: <EdgeLiveEvents rows={rows} mergeRows={mergeRows} cameraOptions={cameraOptions} /> },
          {
            value: 'review',
            label: pendingCount ? `Review queue (${pendingCount})` : 'Review queue',
            panel: <EdgeReviewQueue subscribe={subscribe} onReviewed={onReviewed} onCountChange={setPendingCount} />,
          },
          {
            value: 'devices',
            label: 'Devices',
            panel: <EdgeDevices devices={devices.devices} loading={devices.loading} error={devices.error} reload={devices.reload} />,
          },
        ]}
      />
    </div>
  );
}
