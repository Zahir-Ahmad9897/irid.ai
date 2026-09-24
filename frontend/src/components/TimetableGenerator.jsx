import React, { useState } from 'react';
import { Loader2, Wand2 } from 'lucide-react';
import StatusBanner from './StatusBanner.jsx';
import { managementApi } from '../management-api.js';

const POLL_MS = 2000;

export default function TimetableGenerator({ catalog, onGenerated }) {
  const [status, setStatus] = useState({ pending: false, error: '', success: '', warnings: [] });

  const buildPayload = () => ({
    config: {
      tick_minutes: 30, day_start_time: '08:00', break_start_time: '13:00',
      break_end_time: '14:00', day_end_time: '16:00',
      working_days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      min_sessions_per_active_day: 1, walking_speed_m_per_min: 80,
      max_borrow_distance_m: 1500, time_limit_sec: 60, num_workers: 8,
      weights: { borrowed_room_dist: 1, consecutive_days_penalty: 10, teacher_gaps: 2, max_daily_ticks_penalty: 5 },
    },
    departments: (catalog.departments || []).map((d) => ({ id: d.id, name: d.name, x: 0, y: 0 })),
    teachers: (catalog.teachers || []).map((t) => ({ id: t.id, name: t.name, home_dept: t.departmentId, max_daily_ticks: 10 })),
    rooms: (catalog.rooms || []).map((r) => ({ id: r.id, dept: r.departmentId, type: 'lecture', capacity: 60 })),
    batches: (catalog.semesters || []).map((s) => ({ id: s.id, dept: s.departmentId, semester: s.name, active_days: [0, 1, 2, 3, 4] })),
    sections: [],
    courses: (catalog.courses || []).map((c) => ({
      id: c.id, name: c.title, batch: c.semesterId || '', credit_hours: c.creditHours || 3,
      teacher: c.teacherId || '', is_merged: false, req_room_type: c.deliveryType === 'lab' ? 'lab' : 'lecture',
    })),
  });

  const pollJob = (jobId) => {
    const timer = setInterval(async () => {
      try {
        const job = await managementApi.timetableJob(jobId);
        if (job.status === 'completed') {
          clearInterval(timer);
          if (job.error) {
            setStatus({ pending: false, error: job.error, success: '', warnings: job.warnings || [] });
          } else {
            setStatus({ pending: false, error: '', success: `Timetable generated (${job.sessions.length} session(s)).`, warnings: job.warnings || [] });
            await onGenerated?.();
          }
        } else if (job.status === 'failed') {
          clearInterval(timer);
          setStatus({ pending: false, error: job.error || 'Timetable generation failed.', success: '', warnings: [] });
        }
      } catch (error) {
        clearInterval(timer);
        setStatus({ pending: false, error: error.message, success: '', warnings: [] });
      }
    }, POLL_MS);
  };

  const generate = async () => {
    setStatus({ pending: true, error: '', success: '', warnings: [] });
    try {
      const { job_id: jobId } = await managementApi.generateTimetable(buildPayload());
      pollJob(jobId);
    } catch (error) {
      setStatus({ pending: false, error: error.message, success: '', warnings: [] });
    }
  };

  return (
    <section className="flat-card p-lg space-y-md" aria-labelledby="timetable-generator-title">
      <div>
        <h3 id="timetable-generator-title" className="text-label-lg text-on-surface">Auto-generate timetable</h3>
        <p className="text-body-sm text-on-surface-muted mt-xs">
          Runs the constraint solver over existing departments, teachers, rooms, semesters and courses.
          This can take up to a minute; you can leave this page while it runs.
        </p>
      </div>
      {status.error && <StatusBanner type="error" message={status.error} onDismiss={() => setStatus((s) => ({ ...s, error: '' }))} />}
      {status.success && <StatusBanner type="success" message={status.success} onDismiss={() => setStatus((s) => ({ ...s, success: '' }))} />}
      {status.warnings.length > 0 && <StatusBanner type="info" message={status.warnings.join(' ')} />}
      <button
        type="button"
        onClick={generate}
        disabled={status.pending}
        className="btn-primary min-h-[44px] px-lg rounded-md inline-flex items-center gap-sm disabled:opacity-50"
      >
        {status.pending ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Wand2 className="w-4 h-4" aria-hidden="true" />}
        {status.pending ? 'Generating…' : 'Generate timetable'}
      </button>
    </section>
  );
}