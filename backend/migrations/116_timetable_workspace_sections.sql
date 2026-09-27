ALTER TABLE external_timetable_workspaces
  ALTER COLUMN workspace SET DEFAULT '{"departments":[],"semesters":[],"sections":[],"courses":[],"teachers":[],"assignments":[],"rooms":[],"daySettings":{"dayStart":"08:00","dayEnd":"17:00","breakStart":"13:00","breakDurationMinutes":60}}'::jsonb;

UPDATE external_timetable_workspaces
   SET workspace=jsonb_set(workspace,'{sections}','[]'::jsonb,true)
 WHERE NOT workspace ? 'sections';
