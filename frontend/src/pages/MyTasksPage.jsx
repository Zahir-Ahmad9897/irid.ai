import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Bell, CheckCircle2, ClipboardCheck, RefreshCw, ScanSearch } from 'lucide-react';
import { Link } from 'react-router-dom';
import { fetchLogs, fetchTenantIdentities } from '../api.js';
import { managementApi } from '../management-api.js';
import { useAuth } from '../context/AuthContext.jsx';
import LatestItems from '../components/LatestItems.jsx';

const priorityStyle = {
  urgent: 'border-status-error-border bg-status-error-bg text-status-error',
  attention: 'border-status-warning-border bg-status-warning-bg text-on-surface',
  normal: 'border-border-subtle bg-surface-card text-on-surface',
};

function taskFromNotification(item) {
  return {
    id: `notification-${item.id}`,
    priority: item.priority === 'urgent' ? 'urgent' : 'normal',
    title: item.message,
    detail: 'Institution notification',
    createdAt: item.createdAt,
    to: '/announcements',
  };
}

export default function MyTasksPage() {
  const { role, entitlements } = useAuth();
  const [source, setSource] = useState({ notifications: [], logs: [], schedule: [], deletions: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    const requests = [
      managementApi.notifications(),
      role === 'teacher' && entitlements.attendance_beta ? managementApi.teacherSchedule() : Promise.resolve({ schedule: [] }),
      ['org_admin', 'log_viewer'].includes(role) && entitlements.security ? fetchLogs({ status: 'unknown' }) : Promise.resolve([]),
      role === 'org_admin' ? fetchTenantIdentities() : Promise.resolve({ deletion_requests: [] }),
    ];
    const [notifications, schedule, logs, identities] = await Promise.allSettled(requests);
    setSource({
      notifications: notifications.status === 'fulfilled' ? notifications.value.notifications || [] : [],
      schedule: schedule.status === 'fulfilled' ? schedule.value.schedule || schedule.value.offerings || [] : [],
      logs: logs.status === 'fulfilled' ? (Array.isArray(logs.value) ? logs.value : logs.value.logs || []) : [],
      deletions: identities.status === 'fulfilled' ? identities.value.deletion_requests || [] : [],
    });
    const failures = [notifications, schedule, logs, identities].filter((result) => result.status === 'rejected');
    if (failures.length) setError(`${failures.length} task source${failures.length > 1 ? 's are' : ' is'} temporarily unavailable.`);
    setLoading(false);
  }, [role, entitlements]);

  useEffect(() => { load(); }, [load, reloadKey]);

  const tasks = useMemo(() => {
    const result = source.notifications.filter((item) => !item.readAt).map(taskFromNotification);

    source.logs.slice(0, 20).forEach((log, index) => {
      result.push({
        id: `recognition-${log.id || index}`,
        priority: log.liveness_status === 'spoof' ? 'urgent' : 'attention',
        title: log.liveness_status === 'spoof' ? 'Review suspected presentation attack' : 'Review unidentified detection',
        detail: [log.camera, log.timestamp ? new Date(log.timestamp).toLocaleString() : null].filter(Boolean).join(' · '),
        createdAt: log.timestamp,
        to: '/logs',
      });
    });

    source.deletions.filter((item) => item.status === 'pending').forEach((item) => {
      result.push({
        id: `deletion-${item.id}`,
        priority: 'attention',
        title: `Review identity deletion request: ${item.name}`,
        detail: item.reason,
        createdAt: item.requested_at,
        to: '/entities',
      });
    });

    source.schedule.forEach((item) => {
      const state = item.sessionState || item.state;
      if (['review', 'active'].includes(state)) {
        result.push({
          id: `attendance-${item.sessionId || item.id}`,
          priority: state === 'active' ? 'urgent' : 'attention',
          title: state === 'active' ? `Active class: ${item.courseTitle || item.courseName || 'Attendance session'}` : `Finalize attendance: ${item.courseTitle || item.courseName || 'Class session'}`,
          detail: state === 'active' ? 'Class session is currently active.' : 'Resolve every attendance exception before finalization.',
          createdAt: item.actualStart || item.scheduledStart,
          to: '/teaching',
        });
      }
    });

    return result.sort((a, b) => {
      const order = { urgent: 0, attention: 1, normal: 2 };
      return order[a.priority] - order[b.priority] || new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
    });
  }, [source]);

  const counts = {
    urgent: tasks.filter((task) => task.priority === 'urgent').length,
    attention: tasks.filter((task) => task.priority === 'attention').length,
    total: tasks.length,
  };

  return (
    <div className="max-w-6xl animate-slide-up space-y-lg">
      <header className="flex flex-wrap items-start justify-between gap-md border-b border-border-subtle pb-md">
        <div>
          <div className="flex items-center gap-sm">
            <ClipboardCheck className="h-6 w-6 text-primary" aria-hidden="true" />
            <h1 className="text-headline-lg text-on-surface">My tasks</h1>
          </div>
          <p className="mt-xs text-body-sm text-on-surface-variant">Prioritized work requiring action in your authorized institutional scope.</p>
        </div>
        <button type="button" onClick={() => setReloadKey((key) => key + 1)} disabled={loading} className="inline-flex min-h-[44px] items-center gap-sm rounded-md border border-border-subtle px-md text-body-sm font-medium hover:bg-surface-hover disabled:opacity-50">
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </button>
      </header>

      <section aria-label="Task summary" className="grid gap-sm sm:grid-cols-3">
        <div className="flat-card p-md"><p className="text-caption uppercase tracking-wide text-on-surface-muted">Open tasks</p><p className="mt-xs text-display-lg">{counts.total}</p></div>
        <div className="flat-card p-md"><p className="text-caption uppercase tracking-wide text-status-error">Urgent</p><p className="mt-xs text-display-lg">{counts.urgent}</p></div>
        <div className="flat-card p-md"><p className="text-caption uppercase tracking-wide text-on-surface-muted">Needs attention</p><p className="mt-xs text-display-lg">{counts.attention}</p></div>
      </section>

      {error && (
        <div role="status" className="flex items-center justify-between gap-md rounded-md border border-status-warning-border bg-status-warning-bg p-md">
          <p className="flex items-center gap-sm text-body-sm"><AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />{error}</p>
          <button type="button" onClick={() => setReloadKey((key) => key + 1)} className="min-h-[40px] rounded-md px-sm text-body-sm font-semibold text-primary hover:bg-surface-hover">Retry</button>
        </div>
      )}

      <section aria-labelledby="task-list-heading">
        <h2 id="task-list-heading" className="mb-sm text-label-md uppercase tracking-wider text-on-surface-muted">Action queue</h2>
        {loading ? (
          <div className="flat-card p-lg" role="status">Loading your authorized task sources…</div>
        ) : tasks.length ? (
          <LatestItems items={tasks} noun="tasks" className="pt-sm">{visibleTasks => <ul className="space-y-sm">
            {visibleTasks.map((task) => (
              <li key={task.id}>
                <Link to={task.to} className={`flex min-h-[72px] items-start gap-md rounded-lg border p-md transition-colors hover:border-primary ${priorityStyle[task.priority]}`}>
                  {task.priority === 'urgent' ? <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" /> : task.priority === 'attention' ? <ScanSearch className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" /> : <Bell className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />}
                  <span className="min-w-0 flex-1">
                    <span className="block text-body-sm font-semibold">{task.title}</span>
                    <span className="mt-xs block text-caption opacity-80">{task.detail || 'Open the related workspace for details.'}</span>
                  </span>
                  <span className="text-caption font-semibold uppercase">{task.priority}</span>
                </Link>
              </li>
            ))}
          </ul>}</LatestItems>
        ) : (
          <div className="flat-card p-xl text-center">
            <CheckCircle2 className="mx-auto h-8 w-8 text-status-success" aria-hidden="true" />
            <h3 className="mt-sm text-body-md font-semibold">No open tasks</h3>
            <p className="mt-xs text-body-sm text-on-surface-muted">There are no actionable exceptions in the available task sources.</p>
          </div>
        )}
      </section>
    </div>
  );
}
