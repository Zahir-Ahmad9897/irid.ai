import React, { useEffect, useState } from 'react';
import { CheckCircle2, XCircle, ScrollText } from 'lucide-react';
import DataGrid from '../components/DataGrid.jsx';
import { fetchLogs } from '../api.js';
import LivenessStatus from '../components/LivenessStatus.jsx';

const STATUS_OPTIONS = [
  { value: 'all', label: 'All detections' },
  { value: 'known', label: 'Known only' },
  { value: 'unknown', label: 'Unknown only' },
];

export default function LogsPage() {
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ total: 0, totalPages: 1 });

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      setLoadError('');
      try {
        const data = await fetchLogs({ page, page_size: 25, status, search: search.trim(), paginated: true });
        if (!cancelled) {
          setLogs(data.items || []);
          setPagination({ total: data.total || 0, totalPages: data.totalPages || 1 });
        }
      } catch (err) {
        if (!cancelled) setLoadError(err.message || 'Entry logs could not be loaded.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, reloadKey, search, status]);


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
          <p className="text-caption text-on-surface-muted">Showing {logs.length} of {pagination.total} matching records. CSV export applies to the current page.</p>
        </div>
      </div>

      {loadError ? <div role="alert" className="flat-card p-lg text-body-sm"><p className="font-medium text-status-error">Entry logs unavailable.</p><p className="mt-xs text-on-surface-variant">{loadError}</p><button type="button" onClick={() => setReloadKey((key) => key + 1)} className="mt-sm min-h-[40px] text-primary underline">Try again</button></div> : <DataGrid
        rows={logs}
        columns={columns}
        loading={loading}
        search={search}
        onSearchChange={(value) => { setSearch(value); setPage(1); }}
        searchPlaceholder="Search by identity…"
        filters={{ key: 'status', label: 'Filter by status', options: STATUS_OPTIONS, value: status, onChange: (value) => { setStatus(value); setPage(1); } }}
        exportFilename={`iridai-logs-page-${page}.csv`}
        serverPagination={{ page, total: pagination.total, totalPages: pagination.totalPages, onPageChange: setPage }}
      />}
    </div>
  );
}
