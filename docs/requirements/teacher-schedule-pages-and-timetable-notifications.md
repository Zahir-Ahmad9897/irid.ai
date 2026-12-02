# Teacher schedule pages and timetable notifications

Added 2026-12-02. ✅ = implemented and tested.

## FR-TIMETABLE-NOTIFY-001 — Tell teachers when an applied timetable changes their classes ✅

- **Goal:** When an administrator applies a generated timetable (or restores an earlier version), each teacher learns that their classes changed and opens their schedule from the bell.
- **Behaviour:** Before and after the apply, each teacher account's classes in the affected departments are compared (course, section, room, weekday, start and end; as lead or co-teacher). Only teachers whose classes differ get one `TIMETABLE_UPDATED` notification:
  - "A new timetable was applied. You now teach N classes a week. Open My teaching schedule …"
  - or, if they have no classes left: "… it has no classes for you. Contact your department administrator …"
- **Failure:** Notifications are written in the same transaction as the apply. A refused or rolled-back apply sends nothing.
- **Authorization:** Unchanged: only academic-scheduling administrators can apply. A notification goes only to that teacher (`recipient_user_id`).
- **UI:** In the bell, a timetable notification links to `/teaching`. The Apply message says how many teachers were notified.
- **Code:** `teacherTimetableSignatures` and `notifyTimetableTeachers` in `auth-service/src/management.js`; `NOTIFICATION_LINKS` in `frontend/src/components/AppHeader.jsx`.
- **Evidence:** `auth-service/tests/timetable-versions.integration.test.js`, which runs on PostgreSQL (PGlite) with all migrations. It checks that a changed teacher is notified, that an identical re-apply notifies nobody, that a newly added co-teacher is notified, that a removed teacher is told, and that a refused apply sends nothing.

## FR-TEACH-SCHEDULE-UI-001 — My teaching schedule, page by page ✅

- **Goal:** Each step has its own page, so the teacher never has to look for a panel further down one long page.
- **Pages:**
  - `/teaching`: the class list.
  - `/teaching/start/:entryId`: start a class.
  - `/teaching/live/:sessionId`: the device camera, with Stop class.
  - `/teaching/review/:sessionId`: attendance review.
- **Navigation:** Every page has "Back to my classes" and opens at the top, with keyboard focus on the page. Opening a review link directly (or refreshing) loads that review.
- **Class list:**
  - A labelled search box filters by course code or title, section, semester, room or weekday.
  - Without a search, the first 5 classes are shown, plus any class that is running now. "Show all N classes" expands the list and "Show less" collapses it.
  - Each class's attendance history is closed by default. "Attendance by class (n)" opens it and "Show less" closes it.
- **Safety kept:** Stopping a class leaves the live page first, which releases the webcam, and only then ends the session on the server. Attendance still needs "I reviewed attendance" before it can be submitted.
- **Testing mode:** When `ATTENDANCE_TEST_MODE=true` (refused in production), the Start page defaults to *now* with a prefilled reason. Cameras can then be tried outside class times. Outside testing mode, the class still starts at the applied timetable time, and the server still refuses a start more than 5 minutes early.
- **Code:** `frontend/src/pages/TeacherSchedulePage.jsx` and `frontend/src/lib/teacherSchedule.js`; the route is `/teaching/*` in `frontend/src/App.jsx`.
- **Evidence:** `frontend/tests/teacher-schedule-diagnostics.test.js` (search, short list, separate pages, Show less), `attendance-review.test.js` and `attendance-capture.test.js`.
- **Not yet verified in a browser:** keyboard flow and the 320 px layout of the new pages.

## Open item: testing mode is on locally

On 2026-12-02 `ATTENDANCE_TEST_MODE=true` was added to the local `auth-service/.env` so cameras can be tested at any time. **Before real use, or before testing timetable rules, remove it and restart the backend.** Then check again that a class cannot start outside 08:00–16:00 or more than 5 minutes early.

## FR-ATTEND-MATCH-002 — Registered student who is not in this class ✅

- **Behaviour:** Class attendance searches the whole university gallery (FR-ATTEND-MATCH-001). A face is labelled **"Registered student — not in this class"** (overlay: NOT IN THIS CLASS) when it is confidently recognized (similarity at or above the threshold, clear margin over the runner-up) but the person is not on this class roster, for example a batch 7 student in a batch 6 class. Such a person is never marked and never named; the name stays "Unknown" and `person_id` stays empty. Weak or unclear faces stay "Unknown".
- **API:** `roster_status` on each prediction is `on_roster`, `not_in_class` or empty. The schema rejects a named or matched `not_in_class` prediction.
- **Code:** `_roster_decision` in `backend/src/recognizer.py`; `DetectionPrediction` in `backend/api/schemas.py`; `AttendanceWebcamPanel.jsx` and `BoundingBoxOverlay.jsx`.
- **Evidence:** `backend/tests/test_attendance_openset.py` and `frontend/tests/attendance-capture.test.js`.

## Start-class refusals and webcam errors ✅

- A refused start (for example, the room is already booked at that time) now pops up in a dialog that explains the next step. It used to appear in a banner at the top of the page, out of view.
- The webcam preview closes before the start request is sent, so a refusal is no longer shown as "No working webcam".
- **Retry webcam** no longer passes the click event as a camera ID (that caused "does not support the requested mode"). Camera errors now name the cause: busy or blocked, unsupported mode, insecure page, or aborted.
