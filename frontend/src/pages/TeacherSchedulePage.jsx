import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarDays,
  Camera,
  Loader2,
  Play,
  Square,
  CheckCircle2,
  XCircle,
  Ban,
  AlertTriangle,
} from "lucide-react";
import { Link } from "react-router-dom";
import StatusBanner from "../components/StatusBanner.jsx";
import { ATTENDANCE_STATUSES, MAX_ATTENDANCE_REASON_LENGTH, acceptedByCamera, reasonRequiredFor, evidenceLabel, fetchCameraSightings, reviewBlocker, reviewerConfirmed, reviewSummary, sightingLabel, sightingsSummary } from "../lib/attendanceReview.js";
import { API_URL } from "../api.js";
import { getApiAccessToken } from "../auth-client.js";
import AttendanceWebcamPanel from "../components/AttendanceWebcamPanel.jsx";
import WebcamPreflight from "../components/WebcamPreflight.jsx";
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
function StartClassPanel({ entry, rooms, testingMode, pending, onStart, onCancel, panelRef }) {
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
  const [customize, setCustomize] = useState(false);
  const [roomConfirmed, setRoomConfirmed] = useState(true);
  const [testingWebcam, setTestingWebcam] = useState(false);
  const [captureMode, setCaptureMode] = useState("teacher_device");
  const [values, setValues] = useState({
    actualRoomId: entry.roomId,
    actualStart: scheduledStart,
    actualEnd: scheduledEnd,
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
    now: entry.organizationNow,
    daySettings: testingMode ? null : entry.daySettings,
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
      ref={panelRef}
      tabIndex={-1}
      className="flat-card scroll-mt-24 p-lg space-y-md"
      aria-labelledby="start-class-title"
    >
      <div>
        <p className="text-label-md text-primary">{entry.courseCode}</p>
        <h2 id="start-class-title" className="text-headline-md">
          Start {entry.courseTitle}
        </h2>
        <p className="mt-xs text-caption font-semibold text-on-surface-muted">
          Semester {entry.semester} · Section {entry.sectionCode}
        </p>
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
        className="btn-primary min-h-[44px] px-md rounded-md"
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
      <fieldset className="space-y-sm">
        <legend className="text-label-md">Attendance camera</legend>
        <label className={`flex min-h-[44px] items-start gap-sm rounded-md border p-md ${captureMode === "teacher_device" ? "border-primary bg-primary-soft" : "border-border-subtle"}`}>
          <input type="radio" name="capture-mode" value="teacher_device" checked={captureMode === "teacher_device"} onChange={() => setCaptureMode("teacher_device")} />
          <span><strong className="block">This device webcam · default</strong><span className="text-body-sm text-on-surface-muted">Preview the webcam before the class session starts.</span></span>
        </label>
        <label className={`flex min-h-[44px] items-start gap-sm rounded-md border p-md ${captureMode === "room_camera" ? "border-primary bg-primary-soft" : "border-border-subtle"}`}>
          <input type="radio" name="capture-mode" value="room_camera" checked={captureMode === "room_camera"} disabled={!selectedRoom?.cameraId} onChange={() => setCaptureMode("room_camera")} />
          <span><strong className="block">Room camera</strong><span className="text-body-sm text-on-surface-muted">{selectedRoom?.cameraId ? `Use the enabled attendance camera in ${selectedRoom.code}.` : "This room has no enabled attendance camera."}</span></span>
        </label>
      </fieldset>
      <div className="flex flex-wrap gap-sm">
        <button
          type="button"
          onClick={() => captureMode === "teacher_device" ? setTestingWebcam(true) : submit("room_camera")}
          disabled={pending || Boolean(validationMessage) || !roomConfirmed || (captureMode === "room_camera" && !selectedRoom?.cameraId)}
          className="btn-primary min-h-[44px] px-lg rounded-md inline-flex gap-sm items-center"
        >
          {pending ? (
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          ) : (
            <Play className="w-4 h-4" aria-hidden="true" />
          )}
          {captureMode === "teacher_device" ? "Preview webcam and start" : "Start with room camera"}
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
      {testingWebcam && <WebcamPreflight onClose={() => setTestingWebcam(false)} onConfirm={() => submit("teacher_device")} />}
    </section>
  );
}

export default function TeacherSchedulePage() {
  const [data, setData] = useState(null);
  const [selected, setSelected] = useState(null);
  const [review, setReview] = useState(null);
  // Pending room-camera sightings for the open review (read-only, FR-ATTEND-EDGE-REVIEW-001).
  const [sightings, setSightings] = useState(null);
  const [webcamSession, setWebcamSession] = useState(null);
  const startPanelRef = useRef(null);
  const reviewPanelRef = useRef(null);
  const [state, setState] = useState({
    pending: false,
    error: "",
    success: "",
  });
  const load = useCallback(
    () =>
      managementApi
        .teacherSchedule()
        .then((next) => {
          setData(next);
          if (next.automaticallyEnded > 0) {
            setWebcamSession(null);
            setState((old) => ({ ...old, success: `${next.automaticallyEnded} class session ended at its configured time. The camera is off and attendance is ready for review.` }));
          }
        })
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
  useEffect(() => {
    if (!selected || !startPanelRef.current) return;
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    startPanelRef.current.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
    startPanelRef.current.focus({ preventScroll: true });
  }, [selected]);
  useEffect(() => {
    if (!review || !reviewPanelRef.current) return;
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    reviewPanelRef.current.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
    reviewPanelRef.current.focus({ preventScroll: true });
  }, [review]);

  const reviewSessionId = review?.sessionId;
  useEffect(() => {
    setSightings(null);
    if (!reviewSessionId) return undefined;
    const controller = new AbortController();
    fetchCameraSightings(reviewSessionId, { apiUrl: API_URL, getToken: getApiAccessToken, signal: controller.signal })
      .then((data) => setSightings({ sessionId: reviewSessionId, data, error: "" }))
      .catch((error) => {
        if (error?.name === "AbortError") return;
        setSightings({ sessionId: reviewSessionId, data: null, error: error?.message || "Camera sightings could not be loaded." });
      });
    return () => controller.abort();
  }, [reviewSessionId]);

  const start = async (input) => {
    setState({ pending: true, error: "", success: "" });
    try {
      const result = await managementApi.startClass(input);
      const startedEntry = selected;
      setSelected(null);
      if (result.captureMode === "teacher_device" || result.cameraSourceType === "browser") {
        setWebcamSession({
          activeSessionId: result.sessionId,
          activeEndsAt: result.actualEnd,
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
    // Unmounting the camera panel releases the browser MediaStream immediately;
    // do not keep the webcam active while the end-class request is in flight.
    if (stop) setWebcamSession(null);
    try {
      const result = stop
        ? await managementApi.endClass(sessionId)
        : await managementApi.sessionAttendance(sessionId);
      setReview({
        ...result,
        reviewConfirmed: false,
        rejectionReason: "",
        // Students the camera did not accept stay unresolved on the server until
        // the teacher submits; the draft shows them absent for an explicit decision.
        students: result.students.map((student) => ({
          ...student,
          status: student.status === "unresolved" ? "absent" : student.status,
          originalStatus: student.status,
          reason: "",
        })),
      });
      setState({
        pending: false,
        error: "",
        success: stop
          ? `Class stopped. Full roster returned: ${result.summary?.total ?? result.students.length} students · ${result.students.filter(acceptedByCamera).length} accepted by the camera · ${result.students.filter(reviewerConfirmed).length} confirmed by a reviewer from camera sightings · ${result.students.filter((student) => !acceptedByCamera(student) && !reviewerConfirmed(student)).length} not accepted (shown absent until you confirm).`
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
      reviewConfirmed: false,
      students: old.students.map((student) =>
        student.id === id ? { ...student, [key]: value } : student,
      ),
    }));
  const finalize = async () => {
    setState({ pending: true, error: "", success: "" });
    try {
      const blocker = reviewBlocker(review.students);
      if (blocker) throw new Error(blocker);
      const records = review.students.map(({ id, status, reason }) => ({
        studentId: id,
        status,
        reason,
      }));
      if (review.state === "finalized" && records.length)
        await managementApi.reviewAttendance(
          review.sessionId,
          records,
        );
      let submission = null;
      if (review.state !== "finalized") submission = await managementApi.finalizeAttendance(review.sessionId, records);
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
  const rejectAttendance = async () => {
    const reason = review.rejectionReason?.trim();
    if (!reason || reason.length < 5) {
      setState((old) => ({ ...old, error: "Explain why you are rejecting this attendance using at least 5 characters.", success: "" }));
      return;
    }
    if (!window.confirm("Reject this complete class attendance? It will not count in attendance reports.")) return;
    setState({ pending: true, error: "", success: "" });
    try {
      await managementApi.rejectAttendance(review.sessionId, reason);
      setReview(null);
      setState({ pending: false, error: "", success: "Attendance rejected. The decision remains in the audit trail and does not count in reports." });
      await load();
    } catch (error) {
      setState({ pending: false, error: error.message, success: "" });
    }
  };
  const deleteAttendance = async (session) => {
    const reason = window.prompt("Why must this submitted class attendance be deleted? Enter at least 5 characters.", "");
    if (!reason?.trim()) return;
    if (reason.trim().length < 5) {
      setState((old) => ({ ...old, error: "Enter a deletion reason of at least 5 characters.", success: "" }));
      return;
    }
    if (!window.confirm(`Delete attendance for Class ${session.classNumber}? This removes the class from attendance reports.`)) return;
    setState({ pending: true, error: "", success: "" });
    try {
      await managementApi.deleteAttendance(session.sessionId, reason.trim());
      if (review?.sessionId === session.sessionId) setReview(null);
      setState({ pending: false, error: "", success: `Class ${session.classNumber} attendance deleted. The deletion remains in the audit trail.` });
      await load();
    } catch (error) {
      setState({ pending: false, error: error.message, success: "" });
    }
  };
  const requestAttendanceCorrection = async () => {
    const changed = review.students.filter((student) => student.status !== student.originalStatus);
    if (!changed.length) return setState((old) => ({ ...old, error: "Change at least one student's attendance before requesting an update.", success: "" }));
    const reason = window.prompt("Why should this finalized attendance be changed? This reason is sent to the administrator.", "");
    if (!reason?.trim() || reason.trim().length < 5) return;
    setState({ pending: true, error: "", success: "" });
    try {
      for (const student of changed) await managementApi.requestAcademicCorrection({ kind: "attendance", sessionId: review.sessionId, studentId: student.id, proposedValue: student.status, reason: reason.trim() });
      setReview(null);
      setState({ pending: false, error: "", success: `${changed.length} attendance correction request(s) sent for administrator review.` });
    } catch (error) { setState({ pending: false, error: error.message, success: "" }); }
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
      {data.testingMode && <StatusBanner type="warning" message="Attendance testing mode is active. Active-day, timetable-period, break-hour and 16-class limits are temporarily disabled; teacher, room and camera concurrency protections still apply." />}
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
              <p className="mt-xs flex flex-wrap items-center gap-xs text-caption text-on-surface-muted">
                <span>{entry.department}</span>
                <span className="rounded-full border border-border-subtle bg-surface-base px-sm py-0.5 font-semibold text-on-surface">Semester {entry.semester}</span>
                <span className="rounded-full border border-border-subtle bg-surface-base px-sm py-0.5 font-semibold text-on-surface">Section {entry.sectionCode}</span>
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
                  onClick={() => {
                    if (window.confirm(`Stop ${entry.courseCode} now? The camera turns off and this class cannot be restarted; you will review attendance next.`)) openReview(entry.activeSessionId, true);
                  }}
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
                  onClick={() => {
                    setSelected({ ...entry, scheduleNext: true });
                    setState((old) => ({ ...old, error: "", success: "" }));
                  }}
                  className="btn-primary min-h-[44px] px-lg rounded-md inline-flex items-center justify-center gap-sm"
                >
                  <Play className="w-4 h-4" aria-hidden="true" />
                  Start class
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
              <ClassAttendanceHistory sessions={sessionsByOffering[entry.offeringId] || []} onReview={openReview} onDelete={deleteAttendance} pending={state.pending} />
            </div>}
          </article>
        ))}
        {!timetable.length && (data.approvedCourses?.length ? (
          <section className="flat-card p-lg" aria-labelledby="approved-courses-title">
            <h2 id="approved-courses-title" className="text-headline-md">Courses awaiting timetable placement</h2>
            <p className="mt-xs text-body-sm text-on-surface-muted">Course approval makes you eligible; it does not assign the applied class. An administrator must assign the offering to your teacher profile.</p>
            <ul className="mt-md divide-y divide-border-subtle">{data.approvedCourses.map((course) => <li key={course.id} className="py-sm text-body-sm"><span className="font-semibold">{course.code} — {course.title}</span><span className="block text-caption text-on-surface-muted">{course.departmentCode} — {course.departmentName}</span><span className={`mt-xs block text-caption ${course.assignedTeacherNames ? 'text-status-warning' : 'text-on-surface-muted'}`}>{course.assignedTeacherNames ? `The applied timetable currently assigns this course to ${course.assignedTeacherNames}. Ask an academic administrator to change the assigned teacher.` : 'No applied timetable offering is assigned to you yet.'}</span></li>)}</ul>
          </section>
        ) : (
          <div className="flat-card p-xl text-center text-on-surface-muted">
            <p className="font-semibold text-on-surface">No courses are linked to your teacher account yet.</p>
            <p className="mt-xs">Your department administrator assigns courses to your profile. Check your tasks for pending requests, or read announcements for scheduling updates.</p>
            <div className="mt-md flex flex-wrap justify-center gap-sm">
              <Link to="/tasks" className="ledger-button ledger-button--primary">Open my tasks</Link>
              <Link to="/announcements" className="ledger-button ledger-button--secondary">Read announcements</Link>
            </div>
          </div>
        ))}
      </div>
      {selected && (
        <StartClassPanel
          key={`${selected.id}:${selected.scheduleNext ? "next" : "current"}`}
          entry={selected}
          rooms={data.rooms}
          testingMode={data.testingMode}
          pending={state.pending}
          onStart={start}
          onCancel={() => setSelected(null)}
          panelRef={startPanelRef}
        />
      )}
      {webcamSession && (
        <AttendanceWebcamPanel
          sessionId={webcamSession.activeSessionId}
          courseTitle={webcamSession.courseTitle}
          endsAt={webcamSession.activeEndsAt}
          onClose={() => setWebcamSession(null)}
        />
      )}
      {review && (
        <section
          ref={reviewPanelRef}
          tabIndex={-1}
          className="flat-card scroll-mt-24 overflow-hidden"
          aria-labelledby="review-title"
        >
          <div className="p-lg border-b border-border-subtle">
            <h2 id="review-title" className="text-headline-md">
              Attendance review
            </h2>
            <p className="text-body-sm text-on-surface-muted mt-xs">
              The camera is off. Students the camera accepted, or a reviewer confirmed from a camera sighting, are marked present; everyone else starts as absent and needs your decision. Nothing is final until you submit.
            </p>
            {(() => {
              const summary = reviewSummary(review.students);
              return <div className="mt-md flex flex-wrap items-center gap-sm text-caption font-semibold" aria-label="Attendance summary">
                <span className="rounded-full bg-status-success-bg px-sm py-xs text-status-success">{summary.present} present</span>
                {summary.late > 0 && <span className="rounded-full bg-status-warning-bg px-sm py-xs text-status-warning">{summary.late} late</span>}
                <span className="rounded-full bg-status-error-bg px-sm py-xs text-status-error">{summary.absent} absent</span>
                {summary.excused > 0 && <span className="rounded-full bg-surface-base px-sm py-xs text-on-surface">{summary.excused} excused</span>}
                <span className="rounded-full bg-surface-base px-sm py-xs text-on-surface-muted">{summary.total} students</span>
                <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-xs font-normal text-body-sm text-on-surface sm:ml-auto">
                  <input type="checkbox" checked={Boolean(review.onlyUndecided)} onChange={(event) => setReview((current) => ({ ...current, onlyUndecided: event.target.checked }))} className="h-4 w-4" />
                  Show only students needing a decision ({summary.needsDecision})
                </label>
              </div>;
            })()}
          </div>
          {sightings?.sessionId === review.sessionId && (sightings.error || sightings.data?.sightings?.length > 0) && (
            <section className="border-b border-border-subtle px-lg py-md" aria-labelledby="camera-sightings-title">
              <h3 id="camera-sightings-title" className="text-body-md font-semibold">Camera sightings needing review</h3>
              {sightings.error ? (
                <p className="mt-xs text-body-sm text-on-surface-muted" role="status">{sightings.error}</p>
              ) : (
                <>
                  <p className="mt-xs text-body-sm text-on-surface-muted">{sightingsSummary(sightings.data)}</p>
                  <ul className="mt-sm space-y-xs text-body-sm" aria-label="Pending room-camera sightings">
                    {sightings.data.sightings.map((sighting) => (
                      <li key={sighting.event_id} className="flex items-start gap-xs">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-status-warning" aria-hidden="true" />
                        <span>{sightingLabel(sighting)}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          )}
          <div className="overflow-x-auto" tabIndex={0} aria-label="Attendance roster">
            <table className="w-full min-w-[720px] text-left text-body-sm">
              <caption className="sr-only">Class roster with camera evidence and attendance decision</caption>
              <thead>
                <tr className="border-b border-border-subtle text-caption text-on-surface-muted">
                  <th scope="col" className="px-lg py-sm">Student</th>
                  <th scope="col" className="px-sm py-sm">Camera evidence</th>
                  <th scope="col" className="px-sm py-sm">Attendance</th>
                  <th scope="col" className="px-sm py-sm pr-lg">Reason</th>
                </tr>
              </thead>
              <tbody>
                {review.students.filter((student) => !review.onlyUndecided || !acceptedByCamera(student)).map((student) => {
                  const accepted = acceptedByCamera(student);
                  const confirmedByReviewer = reviewerConfirmed(student);
                  const pendingSightings = sightings?.sessionId === review.sessionId ? sightings.data?.possible_matches || 0 : 0;
                  const reasonRequired = reasonRequiredFor(student);
                  const reasonMissing = reasonRequired && !student.reason?.trim();
                  return (
                    <tr key={student.id} className="border-b border-border-subtle align-top">
                      <td className={`border-l-4 px-lg py-sm ${accepted ? "border-l-transparent" : "border-l-status-warning-border"}`}>
                        <strong>{student.name}</strong>
                        <span className="block text-caption text-on-surface-muted">{student.registrationNumber || "No registration number"}</span>
                      </td>
                      <td className="px-sm py-sm">
                        <span className={`inline-flex items-start gap-xs ${accepted ? "text-status-success" : "text-status-warning"}`}>
                          {accepted ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> : confirmedByReviewer ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />}
                          <span className="text-on-surface">{evidenceLabel(student, undefined, { pendingSightings })}</span>
                        </span>
                      </td>
                      <td className="px-sm py-sm">
                        <fieldset>
                          <legend className="sr-only">Attendance for {student.name}</legend>
                          <div className="inline-flex flex-wrap gap-xs">
                            {ATTENDANCE_STATUSES.map((option) => (
                              <label key={option.value} className={`inline-flex min-h-[44px] cursor-pointer items-center rounded-md border px-sm text-caption font-semibold focus-within:ring-2 focus-within:ring-primary ${student.status === option.value ? "border-primary bg-primary-soft text-primary" : "border-border-subtle text-on-surface-muted hover:bg-surface-hover"}`}>
                                <input type="radio" className="sr-only" name={`attendance-${student.id}`} value={option.value} checked={student.status === option.value} onChange={() => setStudent(student.id, "status", option.value)} />
                                {student.status === option.value && <CheckCircle2 className="mr-xs h-3.5 w-3.5" aria-hidden="true" />}
                                {option.label}
                              </label>
                            ))}
                          </div>
                        </fieldset>
                      </td>
                      <td className="px-sm py-sm pr-lg">
                        <label className="sr-only" htmlFor={`attendance-reason-${student.id}`}>Reason for {student.name}</label>
                        <input
                          id={`attendance-reason-${student.id}`}
                          className={`input-flat min-h-[44px] w-full rounded px-sm ${reasonMissing ? "border-status-error" : ""}`}
                          value={student.reason}
                          aria-invalid={reasonMissing || undefined}
                          aria-describedby={reasonMissing ? `attendance-reason-hint-${student.id}` : undefined}
                          maxLength={MAX_ATTENDANCE_REASON_LENGTH}
                          onChange={(event) => setStudent(student.id, "reason", event.target.value)}
                          placeholder={reasonRequired ? "Required for this change" : "Optional note"}
                        />
                        {reasonMissing && <span id={`attendance-reason-hint-${student.id}`} className="mt-xs block text-caption text-status-error">Reason required.</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="p-lg">
            {(review.state !== "finalized" || (review.teacherEditableUntil && new Date(review.teacherEditableUntil) > new Date())) ? (!review.reviewConfirmed ? <button
              type="button"
              onClick={() => setReview((current) => ({ ...current, reviewConfirmed: true }))}
              disabled={state.pending || !review.students.length}
              className="btn-primary min-h-[44px] px-lg rounded-md"
            >
              I reviewed attendance
            </button> : review.state === "finalized" ? <button
              type="button"
              onClick={finalize}
              disabled={state.pending}
              className="btn-primary min-h-[44px] px-lg rounded-md"
            >
              {state.pending ? "Saving…" : "Save attendance changes"}
            </button> : <div className="space-y-sm">
              <label className="block max-w-xl text-body-sm font-semibold" htmlFor="attendance-rejection-reason">Rejection reason</label>
              <textarea
                id="attendance-rejection-reason"
                className="input-flat min-h-20 w-full max-w-xl rounded-md p-sm"
                value={review.rejectionReason || ""}
                onChange={(event) => setReview((current) => ({ ...current, rejectionReason: event.target.value }))}
                maxLength={2000}
                placeholder="Required only when rejecting this generated attendance"
              />
              <div className="flex flex-wrap gap-sm">
                <button type="button" onClick={rejectAttendance} disabled={state.pending} className="btn-secondary min-h-[44px] rounded-md px-lg inline-flex items-center gap-sm text-status-error"><Ban className="h-4 w-4" aria-hidden="true" />Reject attendance</button>
                <button type="button" onClick={finalize} disabled={state.pending} className="btn-primary min-h-[44px] rounded-md px-lg">{state.pending ? "Saving…" : "Submit attendance"}</button>
              </div>
              <p className="text-body-sm text-on-surface-muted">Submit finalizes the complete roster. Reject records your reason and excludes this class from attendance reports.</p>
            </div>) : <div><button type="button" onClick={requestAttendanceCorrection} disabled={state.pending} className="btn-primary min-h-[44px] rounded-md px-lg">{state.pending ? "Sending request…" : "Request attendance update"}</button><p className="mt-xs text-body-sm text-on-surface-muted">The finalized record changes only if an administrator approves your request.</p></div>}
            {review.teacherEditableUntil && <p className="mt-sm text-body-sm text-on-surface-muted">Teacher editing closes: {new Date(review.teacherEditableUntil).toLocaleString()}. After that, an administrator must record the correction and reason.</p>}
          </div>
        </section>
      )}
    </div>
  );
}
