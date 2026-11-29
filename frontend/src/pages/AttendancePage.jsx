import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarDays, Video } from 'lucide-react';
import { managementApi } from '../management-api.js';
import LatestItems from '../components/LatestItems.jsx';

export default function AttendancePage() {
  const [state, setState] = useState({ loading: true, error: '', cameras: [] });
  const load = () => {
    setState((current) => ({ ...current, loading: true, error: '' }));
    managementApi.listCameras()
      .then((data) => setState({ loading: false, error: '', cameras: (data.cameras || []).filter((camera) => camera.purpose === 'attendance') }))
      .catch((error) => setState({ loading: false, error: error.message || 'Attendance cameras could not be loaded.', cameras: [] }));
  };
  useEffect(load, []);
  return <div className="max-w-5xl space-y-lg">
    <header className="overflow-hidden rounded-xl border border-border-subtle bg-surface-elevated p-lg">
      <p className="text-label-sm uppercase tracking-wider text-on-surface-muted">Academic / Attendance</p>
      <h1 className="text-headline-lg">Attendance cameras</h1>
      <p className="mt-xs text-body-sm text-on-surface-variant">Check which classroom cameras are ready to record attendance. Attendance is recorded during an active class after a live match and liveness check; teachers review and finalize it.</p>
      <p className="mt-sm text-body-sm">Looking for student attendance records? Open <Link to="/attendance-reports" className="text-primary underline">Attendance reports</Link>.</p>
    </header>
    <section aria-labelledby="attendance-cameras" className="overflow-hidden rounded-xl border border-border-subtle bg-surface-elevated shadow-level-1">
      <div className="flex flex-col gap-sm border-b border-border-subtle p-md sm:flex-row sm:items-center sm:justify-between">
        <div><h2 id="attendance-cameras" className="text-headline-md">Attendance cameras</h2><p className="text-body-sm text-on-surface-muted">Configured cameras for classroom attendance.</p></div>
        <Link to="/administration" className="inline-flex min-h-[44px] items-center text-body-sm font-medium text-primary">Manage cameras</Link>
      </div>
      {state.loading ? <p role="status" className="p-lg text-body-sm">Loading cameras…</p>
        : state.error ? <div role="alert" className="p-lg text-body-sm text-status-error"><p>{state.error}</p><button type="button" onClick={load} className="mt-sm min-h-[40px] underline">Try again</button></div>
          : !state.cameras.length ? <p className="p-lg text-body-sm text-on-surface-muted">No attendance cameras configured. Set one up in Administration.</p>
            : <LatestItems items={[...state.cameras].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))} noun="cameras" className="p-md">{visible => <ul className="divide-y divide-border-subtle">{visible.map((camera) => <li key={camera.id} className="flex flex-wrap items-center justify-between gap-sm px-md py-sm"><div><p className="text-body-sm font-medium">{camera.name}</p><p className="text-caption text-on-surface-muted">{camera.location || 'Location not specified'}</p></div><span className="text-caption text-on-surface-variant">{camera.enabled ? 'Enabled' : 'Disabled'}</span></li>)}</ul>}</LatestItems>}
    </section>
    <section aria-labelledby="attendance-workflow" className="rounded-xl border border-border-subtle bg-surface-base p-lg">
      <h2 id="attendance-workflow" className="text-headline-md">Class attendance workflow</h2>
      <ol className="mt-md grid gap-md text-body-sm text-on-surface-variant md:grid-cols-3">
        <li className="rounded-lg bg-surface-elevated p-md"><strong className="mb-xs block text-primary">01 · Prepare</strong>Configure a course, timetable, roster, and attendance camera in Academic setup.</li>
        <li className="rounded-lg bg-surface-elevated p-md"><strong className="mb-xs block text-primary">02 · Capture</strong>The teacher starts the scheduled class from My teaching schedule.</li>
        <li className="rounded-lg bg-surface-elevated p-md"><strong className="mb-xs block text-primary">03 · Review</strong>Live matches provide evidence; the teacher reviews uncertain or missing students and finalizes the session.</li>
      </ol>
      <p className="mt-md text-body-sm text-on-surface-muted">Course attendance percentages and department-wide review are not available in this screen yet.</p>
    </section>
    <div className="grid gap-md sm:grid-cols-2">
      <Link to="/live" className="flat-card flex items-start gap-md p-md hover:bg-surface-hover"><Video className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" /><span><strong className="block text-body-sm">Open camera check-in</strong><span className="text-body-sm text-on-surface-muted">Select an enabled camera and start the local feed.</span></span></Link>
      <div className="flat-card flex items-start gap-md p-md"><CalendarDays className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" /><div><strong className="block text-body-sm">Class session review</strong><p className="text-body-sm text-on-surface-muted">Teachers start sessions and review attendance from My teaching schedule. Department administrators manage the timetable in Academic setup.</p></div></div>
    </div>
  </div>;
}
