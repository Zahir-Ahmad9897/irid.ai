import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ScanFace, UserPlus, ShieldCheck, Database, Video, Layers, Users, AlertTriangle, ArrowRight, Activity, Clock, CheckCircle2, RefreshCw, Settings, BookOpen } from 'lucide-react';
import { listIdentities, fetchHealth, fetchLogs } from '../api.js';
import { SkeletonCard } from '../components/ui.jsx';
import { useAuth } from '../context/AuthContext.jsx';

const TASKS = [
  { to: '/live', Icon: Video, label: 'Camera check-in', desc: 'Use a connected camera for continuous matching.' },
  { to: '/recognize', Icon: ScanFace, label: 'Verify an image', desc: 'Check faces in one locally prepared image.' },
  { to: '/enroll', Icon: UserPlus, label: 'Enroll one identity', desc: 'Add a consented subject with a clear photograph.' },
  { to: '/bulk-enroll', Icon: Layers, label: 'Enroll a batch', desc: 'Review and process multiple named photographs.' },
  { to: '/administration', Icon: Settings, label: 'Administration', desc: 'Manage organization, departments, and roles.' },
  { to: '/entities', Icon: Users, label: 'Students & faculty', desc: 'Browse and manage enrolled subjects.' },
];

export default function DashboardPage() {
  const { entitlements } = useAuth();
  const [identities, setIdentities] = useState(null);
  const [logs, setLogs] = useState(null);
  const [health, setHealth] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    setError('');
    Promise.allSettled([listIdentities(), fetchLogs(), fetchHealth()])
      .then(([identityResult, logsResult, healthResult]) => {
        if (!mounted) return;
        const idData = identityResult.status === 'fulfilled' && Array.isArray(identityResult.value) ? identityResult.value : null;
        const logsData = logsResult.status === 'fulfilled' && Array.isArray(logsResult.value) ? logsResult.value : null;
        const healthData = healthResult.status === 'fulfilled' ? healthResult.value : null;
        setIdentities(idData?.length ?? null);
        setLogs(logsData?.slice(0, 5) ?? null);
        setHealth(healthData);
        const failure = [logsResult, identityResult, healthResult].find((result) => result.status === 'rejected');
        setError(failure?.reason?.message || '');
      })
      .finally(() => { if (mounted) setLoading(false); });
    return () => { mounted = false; };
  }, [reloadKey]);

  return (
    <div className="max-w-6xl animate-slide-up space-y-lg">
      <div className="flex items-end justify-between border-b border-border-subtle pb-md">
        <div>
          <div className="flex items-center gap-sm mb-xs">
            <Activity className="w-6 h-6 text-primary" />
            <h1 className="text-display-lg text-on-surface tracking-tight">Operations overview</h1>
          </div>
          <p className="text-body-md text-on-surface-variant">Review live system data and open the work you need.</p>
        </div>
      </div>

      <div className="grid lg:grid-cols-3 gap-lg">
        {/* Main Column */}
        <div className="lg:col-span-2 space-y-lg">

          <section aria-labelledby="quick-actions">
            <h2 id="quick-actions" className="text-label-md text-on-surface-muted uppercase tracking-wider mb-sm">Quick Actions</h2>
            <div className="grid sm:grid-cols-2 gap-sm">
              {TASKS.filter(({ to }) => !['/live', '/recognize'].includes(to) || entitlements?.security).map(({ to, Icon, label, desc }) => (
                <Link key={to} to={to} className="group flat-card p-md flex flex-col gap-sm hover:border-primary transition-all">
                  <div className="flex items-center gap-sm text-primary">
                    <Icon aria-hidden="true" className="w-5 h-5 shrink-0" strokeWidth={2} />
                    <h3 className="text-body-md font-semibold text-on-surface group-hover:text-primary transition-colors">{label}</h3>
                  </div>
                  <p className="text-body-sm text-on-surface-variant flex-grow">{desc}</p>
                </Link>
              ))}
            </div>
          </section>

          <section aria-labelledby="recent-activity">
            <div className="flex items-center justify-between mb-sm">
              <h2 id="recent-activity" className="text-label-md text-on-surface-muted uppercase tracking-wider">Recent Activity</h2>
              <Link to="/logs" className="text-body-sm text-primary hover:underline flex items-center gap-xs">View all <ArrowRight className="w-3 h-3"/></Link>
            </div>
            <div className="flat-card overflow-hidden">
              {loading ? (
                <div className="p-md space-y-sm">
                   <SkeletonCard />
                </div>
              ) : logs === null ? (
                <div className="p-lg text-center" role="alert">
                  <AlertTriangle className="mx-auto mb-sm h-5 w-5 text-status-error" />
                  <p className="text-body-sm text-on-surface">Live operational data is unavailable.</p>
                  <p className="mt-xs text-caption text-on-surface-muted">{error}</p>
                  <button type="button" onClick={() => setReloadKey((key) => key + 1)} className="mt-md inline-flex min-h-[40px] items-center gap-xs rounded-md border border-border-subtle px-md text-body-sm text-on-surface hover:bg-surface-hover">
                    <RefreshCw className="h-4 w-4" /> Retry
                  </button>
                </div>
              ) : logs?.length > 0 ? (
                <ul className="divide-y divide-border-subtle">
                  {logs.map((log, i) => (
                    <li key={i} className="p-sm px-md flex items-center justify-between hover:bg-surface-hover transition-colors">
                      <div className="flex items-center gap-md">
                        {log.status === 'known' ? <CheckCircle2 className="w-4 h-4 text-status-success"/> : <AlertTriangle className="w-4 h-4 text-status-error"/>}
                        <div>
                          <p className="text-body-sm font-medium text-on-surface">{log.name || 'Unknown'}</p>
                          <p className="text-caption text-on-surface-muted font-mono">{typeof log.confidence === 'number' ? `${(log.confidence * 100).toFixed(1)}% similarity` : 'Recognition blocked'}</p>
                        </div>
                      </div>
                      <div className="text-right">
                         <p className="text-caption text-on-surface-variant flex items-center justify-end gap-xs"><Clock className="w-3 h-3"/> {new Date(log.timestamp).toLocaleTimeString()}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="p-xl text-center text-on-surface-muted text-body-sm">
                  No recent activity found.
                </div>
              )}
            </div>
          </section>
        </div>

        {/* Sidebar Column */}
        <div className="space-y-lg">
          <section aria-labelledby="system-status">
            <h2 id="system-status" className="text-label-md text-on-surface-muted uppercase tracking-wider mb-sm">System Status</h2>
            <div className="flat-card p-md space-y-md">
              <div className="flex items-start gap-md">
                <ShieldCheck aria-hidden="true" className={`w-5 h-5 shrink-0 ${health ? 'text-status-success' : 'text-status-error'}`} />
                <div><p className="text-body-sm font-semibold text-on-surface">{health ? 'Authenticated API' : 'Status unavailable'}</p><p className="text-caption text-on-surface-muted">Live protected request</p></div>
              </div>
              <div className="flex items-start gap-md">
                <Database aria-hidden="true" className={`w-5 h-5 shrink-0 ${logs !== null ? 'text-status-success' : 'text-status-error'}`} />
                <div><p className="text-body-sm font-semibold text-on-surface">{logs !== null ? 'Records connected' : 'Records unavailable'}</p><p className="text-caption text-on-surface-muted">Verified by live queries</p></div>
              </div>
              <div className="flex items-start gap-md">
                <ScanFace aria-hidden="true" className={`w-5 h-5 shrink-0 ${health?.status === 'healthy' ? 'text-status-success' : 'text-status-error'}`} />
                <div><p className="text-body-sm font-semibold text-on-surface">{health?.status === 'healthy' ? 'Models ready' : 'Model status unavailable'}</p><p className="text-caption text-on-surface-muted">{health ? `${health.recognition_model} · ${health.liveness_model}` : 'No readiness response'}</p></div>
              </div>
            </div>
          </section>

          <section aria-labelledby="metrics">
             <h2 id="metrics" className="text-label-md text-on-surface-muted uppercase tracking-wider mb-sm">Live Metrics</h2>
             <div className="flat-card p-md flex items-center justify-between">
                <div>
                  <p className="text-caption text-on-surface-variant mb-xs">Enrolled Identities</p>
                  {loading ? <div className="h-8 w-16 bg-surface-hover animate-pulse rounded"></div> : <p className="text-display-lg font-mono text-on-surface">{identities ?? '—'}</p>}
                </div>
                <Users className="w-8 h-8 text-primary opacity-50" />
             </div>
             <Link to="/entities" className="mt-sm block text-center w-full btn-primary py-sm rounded-lg text-body-sm">Manage Directory</Link>
          </section>
        </div>
      </div>
    </div>
  );
}
