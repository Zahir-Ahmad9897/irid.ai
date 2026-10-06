import React, { useState } from "react";
import { ChevronDown, ChevronUp, Trash2 } from "lucide-react";
import LatestItems from './LatestItems.jsx';

const countLabel = (session) => {
  if (session.state === "active") return "In progress";
  if (session.state === "rejected") return "Rejected";
  const recorded = session.present + session.late + session.absent + session.excused;
  return `${recorded}/${session.studentCount} reviewed`;
};

export default function ClassAttendanceHistory({ sessions, onReview, onDelete, pending }) {
  const [expanded, setExpanded] = useState(null);

  if (!sessions.length) {
    return <p className="text-body-sm text-on-surface-muted">No class attendance has been recorded yet.</p>;
  }

  return (
    <LatestItems items={[...sessions].sort((a, b) => new Date(b.actualStart || b.scheduledStart) - new Date(a.actualStart || a.scheduledStart))} noun="class sessions" initialCount={3} revealAll className="mt-sm">{visible => <ol className="divide-y divide-border-subtle border border-border-subtle rounded-md">
      {visible.map((session) => {
        const open = expanded === session.sessionId;
        const editableUntil = session.teacherEditableUntil ? new Date(session.teacherEditableUntil) : null;
        const canDelete = session.state === "finalized" && editableUntil && editableUntil > new Date();
        const canReview = !["active", "rejected"].includes(session.state);
        return (
          <li key={session.sessionId} className="relative">
            <button
              type="button"
              className={`w-full min-h-[56px] px-md py-sm flex items-center justify-between gap-md text-left hover:bg-surface-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ${(canReview || canDelete) ? "lg:pr-72" : ""}`}
              aria-expanded={open}
              aria-controls={`class-${session.sessionId}`}
              onClick={() => setExpanded(open ? null : session.sessionId)}
            >
              <span>
                <strong>Class {session.classNumber}</strong>
                <span className="block text-caption text-on-surface-muted">
                  {new Date(session.actualStart || session.scheduledStart).toLocaleString()} · {session.roomCode}
                </span>
              </span>
              <span className="inline-flex items-center gap-sm text-body-sm">
                {countLabel(session)}
                {open ? <ChevronUp className="w-4 h-4" aria-hidden="true" /> : <ChevronDown className="w-4 h-4" aria-hidden="true" />}
              </span>
            </button>
            {(canReview || canDelete) && <div className="flex flex-wrap items-center justify-end gap-xs border-t border-border-subtle px-sm py-xs lg:absolute lg:right-sm lg:top-2 lg:border-0 lg:p-0">
              {canReview && <button type="button" className="min-h-[40px] rounded-md px-sm text-caption font-semibold text-on-surface hover:bg-primary-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary" disabled={pending} onClick={() => onReview(session.sessionId)}>
                Review attendance
              </button>}
              {canDelete && <button type="button" className="min-h-[40px] rounded-md px-sm text-caption font-semibold text-status-error hover:bg-status-error-bg focus-visible:outline focus-visible:outline-2 focus-visible:outline-status-error" disabled={pending} onClick={() => onDelete(session)}>
                <Trash2 className="mr-xs inline h-4 w-4" aria-hidden="true" />Delete attendance
              </button>}
            </div>}
            {open && (
              <div id={`class-${session.sessionId}`} className="px-md pb-md bg-surface-base">
                <dl className="grid grid-cols-2 gap-xs text-body-sm sm:grid-cols-5 py-sm">
                  <div><dt className="text-caption text-on-surface-muted">Present</dt><dd>{session.present}</dd></div>
                  <div><dt className="text-caption text-on-surface-muted">Late</dt><dd>{session.late}</dd></div>
                  <div><dt className="text-caption text-on-surface-muted">Absent</dt><dd>{session.absent}</dd></div>
                  <div><dt className="text-caption text-on-surface-muted">Excused</dt><dd>{session.excused}</dd></div>
                  <div><dt className="text-caption text-on-surface-muted">Unresolved</dt><dd>{session.unresolved}</dd></div>
                </dl>
              </div>
            )}
          </li>
        );
      })}
    </ol>}</LatestItems>
  );
}
