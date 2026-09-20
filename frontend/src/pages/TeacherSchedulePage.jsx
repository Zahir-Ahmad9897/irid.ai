import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  CalendarDays,
  Camera,
  CalendarPlus,
  Loader2,
  Play,
  Square,
} from "lucide-react";
import StatusBanner from "../components/StatusBanner.jsx";
import AttendanceWebcamPanel from "../components/AttendanceWebcamPanel.jsx";
import ClassAttendanceHistory from "../components/ClassAttendanceHistory.jsx";
import { managementApi } from "../management-api.js";
import { classStartValidation, currentClassWindow, nextClassDate } from "../schedule-policy.js";

const days = [
  "",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
const attendanceStatuses = [
  "unresolved",
  "present",
  "absent",
  "late",
  "excused",
];

function StartClassPanel({ entry, rooms, pending, onStart, onCancel }) {
  const scheduledDate = nextClassDate(
    entry.dayOfWeek,
    entry.effectiveFrom,
    true,
  );
  const scheduledStart = `${scheduledDate}T${entry.startTime.slice(0, 5)}`;
  const scheduledEnd = `${scheduledDate}T${entry.endTime.slice(0, 5)}`;
  const [startHours, startMinutes] = entry.startTime.split(":").map(Number);
  const [endHours, endMinutes] = entry.endTime.split(":").map(Number);
  const timetableDuration = Math.max(1, (endHours * 60 + endMinutes) - (startHours * 60 + startMinutes));
  const currentWindow = useMemo(
    () => currentClassWindow(timetableDuration, entry.organizationNow),
    [entry.organizationNow, timetableDuration],
  );
  const [customize, setCustomize] = useState(true);
  const [roomConfirmed, setRoomConfirmed] = useState(false);
  const [values, setValues] = useState({
    actualRoomId: entry.roomId,
    actualStart: currentWindow.start,
    actualEnd: currentWindow.end,
    overrideReason: "",
  });
  const changed =
    values.actualRoomId !== entry.roomId ||
    values.actualStart !== scheduledStart ||
    values.actualEnd !== scheduledEnd;
  const selectedRoom = rooms.find((room) => room.id === values.actualRoomId);
  const validationMessage = classStartValidation({
    actualStart: values.actualStart,
    actualEnd: values.actualEnd,
    changed,
    overrideReason: values.overrideReason,
  });

  const submit = (captureMode) =>
    onStart({
      timetableEntryId: entry.id,
      scheduledDate: (customize ? values.actualStart : scheduledStart).slice(0, 10),
      actualRoomId: customize ? values.actualRoomId : entry.roomId,
      actualStart: customize ? values.actualStart : "",
      actualEnd: customize ? values.actualEnd : "",
      overrideReason: customize && changed ? values.overrideReason.trim() : "",
      captureMode,
    });

  return (
    <section
      className="flat-card p-lg space-y-md"
      aria-labelledby="start-class-title"
    >
      <div>
        <p className="text-label-md text-primary">{entry.courseCode}</p>
        <h2 id="start-class-title" className="text-headline-md">
          Start {entry.courseTitle}
        </h2>
        <p className="text-body-sm text-on-surface-muted mt-xs">
          Start now using the normal class duration, or choose another valid time in the course period.
        </p>
      </div>
      <dl className="grid gap-sm rounded-lg border border-border-subtle bg-surface-base p-md sm:grid-cols-3">
        <div>
          <dt className="text-caption text-on-surface-muted">Date</dt>
          <dd className="text-body-sm font-medium">{(customize ? values.actualStart : scheduledStart).slice(0, 10)}</dd>
        </div>
        <div>
          <dt className="text-caption text-on-surface-muted">Time</dt>
          <dd className="text-body-sm font-medium">
            {customize
              ? `${values.actualStart.slice(11, 16)}–${values.actualEnd.slice(11, 16)}`
              : `${entry.startTime.slice(0, 5)}–${entry.endTime.slice(0, 5)}`}
          </dd>
        </div>
        <div>
          <dt className="text-caption text-on-surface-muted">
            Room and camera
          </dt>
          <dd className="text-body-sm font-medium">
            {entry.roomCode} — {entry.roomName}
          </dd>
        </div>
      </dl>
      <label className="text-label-md space-y-xs">
        <span>Confirm the room before starting</span>
        <select
          className="input-flat min-h-[44px] px-md rounded-md w-full"
          value={roomConfirmed ? values.actualRoomId : ""}
          onChange={(event) => {
            setRoomConfirmed(Boolean(event.target.value));
            if (event.target.value) {
              setValues((old) => ({ ...old, actualRoomId: event.target.value }));
              if (event.target.value !== entry.roomId) setCustomize(true);
            }
          }}
        >
          <option value="">Select and confirm room…</option>
          {rooms.map((room) => <option key={room.id} value={room.id}>{room.code} — {room.name}{room.cameraId ? " — attendance camera ready" : " — no room camera"}</option>)}
        </select>
      </label>
      <button
        type="button"
        aria-expanded={customize}
        onClick={() => setCustomize((current) => {
          if (current) {
            setValues((old) => ({ ...old, actualRoomId: entry.roomId, actualStart: scheduledStart, actualEnd: scheduledEnd, overrideReason: "" }));
          } else {
            const nowWindow = currentClassWindow(timetableDuration, entry.organizationNow);
            setValues((old) => ({ ...old, actualStart: nowWindow.start, actualEnd: nowWindow.end, overrideReason: "" }));
          }
          return !current;
        })}
        className="btn-secondary min-h-[44px] px-md rounded-md"
      >
        {customize ? "Use next timetable time" : "Start now or choose another time"}
      </button>
      {customize && (
        <div className="grid gap-md sm:grid-cols-2">
          <label className="text-label-md space-y-xs sm:col-span-2">
            <span>Room for this class</span>
            <select
              className="input-flat min-h-[44px] px-md rounded-md w-full"
              value={values.actualRoomId}
              onChange={(event) =>
                setValues((old) => ({
                  ...old,
                  actualRoomId: event.target.value,
                }))
              }
            >
              {rooms.map((room) => (
                <option key={room.id} value={room.id}>
                  {room.code} — {room.name}
                  {room.cameraId ? " — camera ready" : " — manual attendance"}
                </option>
              ))}
            </select>
          </label>
          <label className="text-label-md space-y-xs">
            <span>Class starts</span>
            <input
              type="datetime-local"
              className="input-flat min-h-[44px] px-md rounded-md w-full"
              value={values.actualStart}
              onChange={(event) =>
                setValues((old) => ({
                  ...old,
                  actualStart: event.target.value,
                }))
              }
            />
          </label>
          <label className="text-label-md space-y-xs">
            <span>Class ends</span>
            <input
              type="datetime-local"
              className="input-flat min-h-[44px] px-md rounded-md w-full"
              value={values.actualEnd}
              onChange={(event) =>
                setValues((old) => ({ ...old, actualEnd: event.target.value }))
              }
            />
          </label>
          {changed && (
            <label className="text-label-md space-y-xs sm:col-span-2">
              <span>Reason for this change</span>
              <input
                required
                className="input-flat min-h-[44px] px-md rounded-md w-full"
                value={values.overrideReason}
                onChange={(event) =>
                  setValues((old) => ({
                    ...old,
                    overrideReason: event.target.value,
                  }))
                }
                placeholder="For example: scheduled room is unavailable"
              />
            </label>
          )}
          {selectedRoom && (
            <p className="text-body-sm text-on-surface-muted sm:col-span-2 inline-flex items-center gap-xs">
              <Camera className="w-4 h-4" aria-hidden="true" />
              {selectedRoom.cameraId
                ? `The ${selectedRoom.code} camera is available. You may still choose your webcam.`
                : "No room camera is configured. Use your webcam or review attendance manually."}
            </p>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-sm">
        <button
          type="button"
          onClick={() => submit("room_camera")}
          disabled={pending || Boolean(validationMessage) || !roomConfirmed || !selectedRoom?.cameraId}
          className="btn-primary min-h-[44px] px-lg rounded-md inline-flex gap-sm items-center"
        >
          {pending ? (
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          ) : (
            <Play className="w-4 h-4" aria-hidden="true" />
          )}
          Start with room camera
        </button>
        <button
          type="button"
          onClick={() => submit("teacher_device")}
          disabled={pending || Boolean(validationMessage) || !roomConfirmed}
          className="btn-secondary min-h-[44px] px-lg rounded-md inline-flex gap-sm items-center"
        >
          <Camera className="w-4 h-4" aria-hidden="true" />
          Use this webcam
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="btn-secondary min-h-[44px] px-lg rounded-md"
        >
          Cancel
        </button>
      </div>
      {validationMessage && (
        <p role="status" className="text-body-sm text-status-warning">
          {validationMessage}
        </p>
      )}
      {!roomConfirmed && <p role="status" className="text-body-sm text-status-warning">Select the room to verify where this class is taking place.</p>}
    </section>
  );
}

export default function TeacherSchedulePage() {
  const [data, setData] = useState(null);
  const [selected, setSelected] = useState(null);
  const [review, setReview] = useState(null);
  const [webcamSession, setWebcamSession] = useState(null);
  const [state, setState] = useState({
    pending: false,
    error: "",
    success: "",
  });
  const load = useCallback(
    () =>
      managementApi
        .teacherSchedule()
        .then(setData)
        .catch((error) =>
          setState((old) => ({ ...old, error: error.message })),
        ),
    [],
  );
  useEffect(() => {
    load();
    const timer = setInterval(load, 15_000);
    return () => clearInterval(timer);
  }, [load]);

  const start = async (input) => {
    setState({ pending: true, error: "", success: "" });
    try {
      const result = await managementApi.startClass(input);
      const startedEntry = selected;
      setSelected(null);
      if (result.captureMode === "teacher_device" || result.cameraSourceType === "browser") {
        setWebcamSession({
          activeSessionId: result.sessionId,
          courseTitle: startedEntry?.courseTitle || "Current class",
        });
      }
      setState({
        pending: false,
        error: "",
        success: result.captureMode === "room_camera"
          ? `${result.cameraName || "The room camera"} is assigned to this class.`
          : "Class started. Allow camera access to use this device for live attendance.",
      });
      await load();
    } catch (error) {
      setState({ pending: false, error: error.message, success: "" });
    }
  };
  const openReview = async (sessionId, stop = false) => {
    setState({ pending: true, error: "", success: "" });
    if (stop && webcamSession?.activeSessionId === sessionId) setWebcamSession(null);
    try {
      const result = stop
        ? await managementApi.endClass(sessionId)
        : await managementApi.sessionAttendance(sessionId);
      setReview({
        ...result,
        students: result.students.map((student) => ({
          ...student,
          status: student.status,
          reason: "",
        })),
      });
      setState({
        pending: false,
        error: "",
        success: stop
          ? "Class stopped. The camera is released and attendance is ready for review."
          : "",
      });
      await load();
    } catch (error) {
      setState({ pending: false, error: error.message, success: "" });
    }
  };
  const setStudent = (id, key, value) =>
    setReview((old) => ({
      ...old,
      students: old.students.map((student) =>
        student.id === id ? { ...student, [key]: value } : student,
      ),
    }));
  const finalize = async () => {
    setState({ pending: true, error: "", success: "" });
    try {
      if (review.students.some((s) => s.status === "unresolved"))
        throw new Error("Review every unresolved student before finalizing.");
      if (review.students.length)
        await managementApi.reviewAttendance(
          review.sessionId,
          review.students.map(({ id, status, reason }) => ({
            studentId: id,
            status,
            reason,
          })),
        );
      let submission = null;
      if (review.state !== "finalized") submission = await managementApi.finalizeAttendance(review.sessionId);
      setReview(null);
      setState({
        pending: false,
        error: "",
        success: review.state === "finalized"
          ? "Attendance changes saved within the teacher editing window."
          : `Attendance submitted. You can edit it until ${new Date(submission.teacherEditableUntil).toLocaleString()}.`,
      });
      await load();
    } catch (error) {
      setState({ pending: false, error: error.message, success: "" });
    }
  };
  const timetable = useMemo(() => data?.timetable || [], [data]);
  const sessionsByOffering = useMemo(() => Object.groupBy?.(data?.sessions || [], (session) => session.offeringId) ||
    (data?.sessions || []).reduce((groups, session) => ({ ...groups, [session.offeringId]: [...(groups[session.offeringId] || []), session] }), {}), [data]);
  const firstEntryByOffering = useMemo(() => timetable.reduce((entries, entry) => {
    if (!entries[entry.offeringId]) entries[entry.offeringId] = entry.id;
    return entries;
  }, {}), [timetable]);
  if (!data)
    return (
      <p role="status" className="text-body-sm text-on-surface-muted">
        Loading your classes…
      </p>
    );

  return (
    <div className="max-w-5xl space-y-lg">
      <header className="flex gap-md">
        <CalendarDays className="w-7 h-7 text-primary" aria-hidden="true" />
        <div>
          <h1 className="text-headline-lg">My classes</h1>
          <p className="text-body-sm text-on-surface-muted">
            Start with the timetable defaults, or change the room and time for
            one class.
          </p>
        </div>
      </header>
      {state.error && <StatusBanner type="error" message={state.error} />}
      {state.success && <StatusBanner type="success" message={state.success} />}
      <div className="space-y-md">
        {timetable.map((entry) => (
          <article
            key={entry.id}
            className="flat-card p-lg space-y-md"
          >
            <div className="flex flex-col gap-md lg:flex-row lg:items-center lg:justify-between">
            <div>
              <p className="text-label-md text-primary">{entry.courseCode}</p>
              <h2 className="text-headline-md">{entry.courseTitle}</h2>
              <p className="text-body-sm text-on-surface-muted mt-xs">
                {entry.department} · {entry.semester}
              </p>
              <p className="text-body-sm mt-xs">
                {days[entry.dayOfWeek]} {entry.startTime.slice(0, 5)}–
                {entry.endTime.slice(0, 5)} · {entry.roomCode} —{" "}
                {entry.roomName}
              </p>
              {entry.sessionState === "active" && (
                <p className="text-body-sm text-status-success mt-sm inline-flex items-center gap-xs">
                  <Camera className="w-4 h-4" aria-hidden="true" />
                  {entry.activeRoomCode} class active until{" "}
                  {new Date(entry.activeEndsAt).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </p>
              )}
            </div>
            {entry.sessionState === "active" ? (
              <div className="flex flex-wrap gap-sm">
                <button
                  type="button"
                  onClick={() => setWebcamSession((current) => current?.activeSessionId === entry.activeSessionId ? null : entry)}
                  className="btn-primary min-h-[44px] px-lg rounded-md inline-flex items-center justify-center gap-sm"
                >
                  <Camera className="w-4 h-4" aria-hidden="true" />
                  {webcamSession?.activeSessionId === entry.activeSessionId ? "Hide camera" : "Show device camera"}
                </button>
                <button
                  type="button"
                  onClick={() => openReview(entry.activeSessionId, true)}
                  disabled={state.pending}
                  className="btn-secondary min-h-[44px] px-lg rounded-md inline-flex items-center justify-center gap-sm text-status-error"
                >
                  <Square className="w-4 h-4" aria-hidden="true" />
                  Stop class
                </button>
              </div>
            ) : ["review", "submitted"].includes(entry.sessionState) ? (
              <div className="flex flex-wrap gap-sm">
                <button
                  type="button"
                  onClick={() => openReview(entry.activeSessionId)}
                  className="btn-primary min-h-[44px] px-lg rounded-md"
                >
                  {entry.sessionState === "submitted" ? "Edit submitted attendance" : "Review attendance"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelected({ ...entry, scheduleNext: true });
                    setState((old) => ({ ...old, error: "", success: "" }));
                  }}
                  className="btn-secondary min-h-[44px] px-lg rounded-md inline-flex items-center justify-center gap-sm"
                >
                  <CalendarPlus className="w-4 h-4" aria-hidden="true" />
                  Start another class
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setSelected(entry);
                  setState((old) => ({ ...old, error: "", success: "" }));
                }}
                className="btn-primary min-h-[44px] px-lg rounded-md inline-flex items-center justify-center gap-sm"
              >
                <Play className="w-4 h-4" aria-hidden="true" />
                Start class
              </button>
            )}
            </div>
            {firstEntryByOffering[entry.offeringId] === entry.id && <div>
              <h3 className="text-label-md mb-sm">Attendance by class</h3>
              <ClassAttendanceHistory sessions={sessionsByOffering[entry.offeringId] || []} onReview={openReview} pending={state.pending} />
            </div>}
          </article>
        ))}
        {!timetable.length && (
          <div className="flat-card p-xl text-center text-on-surface-muted">
            No courses are assigned to you.
          </div>
        )}
      </div>
      {selected && (
        <StartClassPanel
          key={`${selected.id}:${selected.scheduleNext ? "next" : "current"}`}
          entry={selected}
          rooms={data.rooms}
          pending={state.pending}
          onStart={start}
          onCancel={() => setSelected(null)}
        />
      )}
      {webcamSession && (
        <AttendanceWebcamPanel
          sessionId={webcamSession.activeSessionId}
          courseTitle={webcamSession.courseTitle}
          onClose={() => setWebcamSession(null)}
        />
      )}
      {review && (
        <section
          className="flat-card overflow-hidden"
          aria-labelledby="review-title"
        >
          <div className="p-lg border-b border-border-subtle">
            <h2 id="review-title" className="text-headline-md">
              Attendance review
            </h2>
            <p className="text-body-sm text-on-surface-muted mt-xs">
              Live matches are pre-confirmed. Review students who were not
              verified.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-body-sm">
              <thead>
                <tr className="border-b">
                  <th className="px-lg py-sm">Student</th>
                  <th>Evidence</th>
                  <th>Status</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {review.students.map((student) => (
                  <tr
                    key={student.id}
                    className="border-b border-border-subtle"
                  >
                    <td className="px-lg py-sm">
                      <strong>{student.name}</strong>
                      <br />
                      <span className="text-caption text-on-surface-muted">
                        {student.registrationNumber || "No registration number"}
                      </span>
                    </td>
                    <td>{student.evidenceStatus.replaceAll("_", " ")}</td>
                    <td>
                      <select
                        className="input-flat min-h-[40px] px-sm rounded"
                        value={student.status}
                        disabled={review.state === "finalized" && (!review.teacherEditableUntil || new Date(review.teacherEditableUntil) <= new Date())}
                        onChange={(event) =>
                          setStudent(student.id, "status", event.target.value)
                        }
                      >
                        {attendanceStatuses.map((status) => (
                          <option key={status}>{status}</option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input
                        className="input-flat min-h-[40px] px-sm rounded"
                        value={student.reason}
                        disabled={review.state === "finalized" && (!review.teacherEditableUntil || new Date(review.teacherEditableUntil) <= new Date())}
                        onChange={(event) =>
                          setStudent(student.id, "reason", event.target.value)
                        }
                        placeholder="Optional note"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="p-lg">
            {(review.state !== "finalized" || (review.teacherEditableUntil && new Date(review.teacherEditableUntil) > new Date())) ? <button
              type="button"
              onClick={finalize}
              disabled={state.pending}
              className="btn-primary min-h-[44px] px-lg rounded-md"
            >
              {state.pending ? "Saving…" : review.state === "finalized" ? "Save attendance changes" : "Submit attendance"}
            </button> : <p role="status" className="text-body-sm text-on-surface-muted">This attendance is read-only because the teacher editing window has closed.</p>}
            {review.teacherEditableUntil && <p className="mt-sm text-body-sm text-on-surface-muted">Teacher editing closes: {new Date(review.teacherEditableUntil).toLocaleString()}. After that, an administrator must record the correction and reason.</p>}
          </div>
        </section>
      )}
    </div>
  );
}
