-- Migration 138 granted timetable_drafts to roles granted INSERT on the job
-- queue. A database whose runtime login *owns* timetable_generation_jobs
-- (tables created before a separate control login ran migrations) has no such
-- grantee, so the worker could complete jobs but not write their drafts.
-- Grant the queue owner the same draft access; harmless when it already has it.
DO $$
DECLARE
  queue_owner text;
BEGIN
  SELECT pg_get_userbyid(relowner) INTO queue_owner
    FROM pg_class WHERE oid = 'timetable_generation_jobs'::regclass;
  IF queue_owner IS DISTINCT FROM current_user THEN
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON timetable_drafts TO %I', queue_owner);
  END IF;
END
$$;
