import React, { useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import LatestItems from './LatestItems.jsx';

const countLabel = (session) => {
  if (session.state === "active") return "In progress";
  const recorded = session.present + session.late + session.absent + session.excused;
  return `${recorded}/${session.studentCount} reviewed`;
};

export default function ClassAttendanceHistory({ sessions, onReview, pending }) {
  const [expanded, setExpanded] = useState(null);

  if (!sessions.length) {
    return <p className="text-body-sm text-on-surface-muted">No class attendance has been recorded yet.</p>;
  }

  return (
    <LatestItems items={[...sessions].sort((a, b) => new Date(b.actualStart || b.scheduledStart) - new Date(a.actualStart || a.scheduledStart))} noun="classes" className="mt-sm">{visible => <ol className="divide-y divide-border-subtle border border-border-subtle rounded-md">
      {visible.map((session) => {
        const open = expanded === session.sessionId;
        return (
          <li key={session.sessionId} className="relative">
            <button
              type="button"
              className={`w-full min-h-[56px] px-md py-sm flex items-center justify-between gap-md text-left hover:bg-surface-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ${session.state !== "active" ? "pr-40" : ""}`}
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
            {session.state !== "active" && <button type="button" className="absolute right-sm top-2 min-h-[40px] rounded-md px-sm text-caption font-semibold text-primary hover:bg-primary-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary" disabled={pending} onClick={() => onReview(session.sessionId)}>
              {session.state === "finalized" ? "View attendance" : "Review attendance"}
            </button>}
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
