-- Separate weekly taught classes from individually supervised academic work.
ALTER TABLE courses ADD COLUMN IF NOT EXISTS scheduling_mode TEXT NOT NULL DEFAULT 'timetabled';
ALTER TABLE courses DROP CONSTRAINT IF EXISTS courses_scheduling_mode_check;
ALTER TABLE courses ADD CONSTRAINT courses_scheduling_mode_check
  CHECK (scheduling_mode IN ('timetabled','supervised'));

COMMENT ON COLUMN courses.scheduling_mode IS
  'timetabled requires teacher/room/weekly slots; supervised is managed through student-supervisor records and excluded from timetable generation';

-- Existing records with an unambiguous project/capstone title are migrated to
-- the non-timetabled mode; administrators can explicitly classify new courses.
UPDATE courses SET scheduling_mode='supervised'
 WHERE scheduling_mode='timetabled'
   AND (title ~* '(^|[[:space:]-])(project|capstone)([[:space:]-]|$)' OR code ~* '^(FYP|PROJECT)');
