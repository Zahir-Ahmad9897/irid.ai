import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, XCircle, ScrollText } from 'lucide-react';
import DataGrid from '../components/DataGrid.jsx';
import { fetchLogs } from '../api.js';
import { useToast } from '../components/ui.jsx';
import LivenessStatus from '../components/LivenessStatus.jsx';

const STATUS_OPTIONS = [
  { value: 'all', label: 'All detections' },
  { value: 'known', label: 'Known only' },
  { value: 'unknown', label: 'Unknown only' },
];

export default function LogsPage() {
  const toast = useToast();
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setLoadError('');
      try {
        const data = await fetchLogs();
        if (!cancelled) setLogs(Array.isArray(data) ? data : data?.logs || []);
      } catch (err) {
        if (!cancelled) setLoadError(err.message || 'Entry logs could not be loaded.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey]);

  const filtered = useMemo(() => {
    return logs.filter((log) => {
      if (status !== 'all' && log.status !== status) return false;
      if (search && !(log.name || 'unknown').toLowerCase().includes(search.toLowerCase())) return false;
      return true;
    });
  }, [logs, status, search]);

  const columns = [
    {
      key: 'timestamp',
      label: 'Timestamp',
      render: (row) => new Date(row.timestamp).toLocaleString(),
      csv: (row) => new Date(row.timestamp).toISOString(),
    },
    { key: 'camera', label: 'Camera' },
    {
      key: 'name',
      label: 'Identity',
      render: (row) => row.name || 'Unknown',
      csv: (row) => row.name || 'Unknown',
    },
    {
      key: 'status',
      label: 'Status',
      render: (row) =>
        row.status === 'known' ? (
          <span className="inline-flex items-center gap-xs px-sm py-1 rounded-full bg-status-success-bg text-status-success text-caption font-semibold">
            <CheckCircle2 className="w-3.5 h-3.5" /> Known
          </span>
        ) : (
          <span className="inline-flex items-center gap-xs px-sm py-1 rounded-full bg-status-error-bg text-status-error text-caption font-semibold">
            <XCircle className="w-3.5 h-3.5" /> Unknown
          </span>
        ),
    },
    {
      key: 'confidence',
      label: 'Similarity',
      render: (row) => typeof row.confidence === 'number' ? `${(row.confidence * 100).toFixed(1)}%` : 'Blocked',
      csv: (row) => typeof row.confidence === 'number' ? (row.confidence * 100).toFixed(1) : '',
    },
    {
      key: 'liveness_status',
      label: 'Liveness',
      render: (row) => row.liveness_status ? (
        <LivenessStatus
          compact
          liveness={{
            status: row.liveness_status,
            score: row.liveness_score,
            frames_evaluated: row.liveness_frames,
          }}
        />
      ) : 'Not recorded',
      csv: (row) => row.liveness_status || '',
    },
  ];

  return (
    <div className="max-w-6xl animate-slide-up">
      <div className="flex items-center gap-md mb-md">
        <div className="w-10 h-10 rounded-lg bg-primary-soft flex items-center justify-center">
          <ScrollText className="w-5 h-5 text-primary" />
        </div>
        <div>
          <h1 className="text-headline-lg text-on-surface">Entry logs</h1>
          <p className="text-body-sm text-on-surface-variant">Known and unknown detections from cameras in your authorized scope.</p>
          <p className="text-caption text-on-surface-muted">Showing up to 500 recent records. Search, filters, and CSV export apply only to the loaded records.</p>
        </div>
      </div>

      {loadError ? <div role="alert" className="flat-card p-lg text-body-sm"><p className="font-medium text-status-error">Entry logs unavailable.</p><p className="mt-xs text-on-surface-variant">{loadError}</p><button type="button" onClick={() => setReloadKey((key) => key + 1)} className="mt-sm min-h-[40px] text-primary underline">Try again</button></div> : <DataGrid
        rows={filtered}
        columns={columns}
        loading={loading}
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search by identity…"
        filters={{ key: 'status', label: 'Filter by status', options: STATUS_OPTIONS, value: status, onChange: setStatus }}
        exportFilename="iridai-logs.csv"
      />}
    </div>
  );
}
