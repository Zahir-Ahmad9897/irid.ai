# Manual Test Checklist — Live Attendance & Timetable

These are the checks automated tests could not cover: a real webcam, a real browser, and two people acting at the same time.
Tick each box when the **Expect** line holds. If it doesn't, note what you saw.

**Setup**
- Run PostgreSQL, the auth service, the backend and the frontend locally.
- Accounts: one teacher (**Teacher A**), one co-teacher on the same course (**Teacher B**), one admin.
- At least one student with an active face enrollment on the course roster.
- Use Chrome or Edge with a working webcam.

---

## A. Live attendance — camera

### A1. Normal class flow
1. Log in as Teacher A → **My classes** → **Start class** (device camera).
2. Let one enrolled student face the camera for a few seconds.
3. Click **Stop class** → confirm.

**Expect**
- [ ] The student appears under **Accepted so far** with a time.
- [ ] The current frame shows "Similarity score 0.xx", not a percentage.
- [ ] Stop asks for confirmation first.
- [ ] After stopping, the camera light turns off and the review screen opens.

### A2. Review screen rules
1. In the review, set one student to **Late** and leave the reason empty → **Submit attendance**.
2. Type a reason → submit again.

**Expect**
- [ ] The first submit is blocked with "Add a reason…"; the field is flagged "Reason required."
- [ ] The second submit succeeds and shows the 48-hour editing deadline.
- [ ] Students the camera didn't accept are flagged "needs your decision" and start as **Absent**.
- [ ] **Show only students needing a decision** hides the accepted students.

### A3. Class ends by itself
1. Start a class with an end time 2–3 minutes from now.
2. Keep the camera open and wait past the end time.

**Expect**
- [ ] The header countdown ("Ends HH:MM · N min left") goes down.
- [ ] At the end time, "Camera stopped. The class end time has been reached…" appears and the camera light turns off.
- [ ] Within about 15 s, the class shows as ready for review.

### A4. Hidden tab
1. During a class, switch to another browser tab for 10 s, then come back.

**Expect**
- [ ] The badge shows **Paused — tab hidden** while you're away, then **Scanning** again.

### A5. Backend goes down mid-class
1. During a class, stop the backend (Python) server for 20 s, then start it again.

**Expect**
- [ ] The panel shows "Retrying in N s", with the wait growing up to 15 s.
- [ ] Scanning resumes on its own once the backend is back. The camera stays on.

### A6. Start class → camera opens immediately
1. Start a class and watch the camera panel that opens right away (don't reopen it).

**Expect**
- [ ] The header shows the class end time; the countdown is not missing.

---

## B. Live attendance — conflicts

### B1. Co-teacher cannot stop your class
1. Teacher A starts a class.
2. Teacher B opens My classes and clicks **Stop class** on it.

**Expect**
- [ ] Teacher B sees "Only the teacher who started this active class can stop it."
- [ ] Teacher A's camera keeps working.

### B2. Room the timetable gives to another course
1. Start a class with **room changed** to a room that has another course scheduled right now (give a reason).

**Expect**
- [ ] Start is refused with "The timetable gives this room to <course> from HH:MM to HH:MM…".

### B3. Same room, two teachers at once
1. Teacher A and Teacher B (on two computers) start classes in the **same room** at the same moment.

**Expect**
- [ ] Exactly one succeeds; the other sees "This room is being used by another active class…".

### B4. Next class right after one ends
1. Let a class end on its own (A3).
2. Immediately (within 15 s) start another class in the same room.

**Expect**
- [ ] It starts with no "room is being used" error.

### B5. Production mode (real date checks)
1. Set `ATTENDANCE_TEST_MODE=false` for the auth service and restart it.
2. Start a class on an active weekday, inside teaching hours.

**Expect**
- [ ] It starts. (Before the fix this always failed with "The class date is outside this timetable period.")
- [ ] Starting outside teaching hours or during the break is refused with a clear message.

### B6. Rejected classes don't use up the limit
1. With test mode off, run and **Reject** a class.
2. Check the class count / start the next class.

**Expect**
- [ ] The rejected class does not count toward the 16-class limit.

### B7. Late enrollment
1. Start a class. While it is running, enroll a new student in the course (admin).
2. Stop the class.

**Expect**
- [ ] The new student appears in the review list, marked as needing a decision.

---

## C. Timetable generator

### C1. Stop generation
1. **Generate timetable** for several departments.
2. While it shows progress, click **Stop generation**.

**Expect**
- [ ] The button shows "Stopping…", then "Generation stopped…" within a few seconds.
- [ ] Any earlier generated timetable is still shown.
- [ ] You can start a new generation right away.

### C2. Student day rules
1. Generate a timetable and open the result grid.

**Expect**
- [ ] Every section has **at least 2 classes** on each day it attends.
- [ ] No gap between two classes of a section is longer than **60 minutes** (the lunch break doesn't count).

---

## Result log

| Test | Pass / Fail | Notes |
|---|---|---|
| A1 | | |
| A2 | | |
| A3 | | |
| A4 | | |
| A5 | | |
| A6 | | |
| B1 | | |
| B2 | | |
| B3 | | |
| B4 | | |
| B5 | | |
| B6 | | |
| B7 | | |
| C1 | | |
| C2 | | |
