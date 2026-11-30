-- timetable_drafts is written in the same transaction that completes a
-- timetable_generation_jobs row, so every role that may write the job queue
-- needs the same access to drafts. Deployments that provision runtime roles
-- with ALTER DEFAULT PRIVILEGES already have it (re-granting is harmless);
-- databases whose runtime grants were applied once to existing tables do not.
DO $$
DECLARE
  queue_writer text;
BEGIN
  FOR queue_writer IN
    SELECT DISTINCT pg_get_userbyid(acl.grantee)
      FROM pg_class AS queue, aclexplode(queue.relacl) AS acl
     WHERE queue.oid = 'timetable_generation_jobs'::regclass
       AND acl.privilege_type = 'INSERT'
       AND acl.grantee <> 0
       AND acl.grantee <> queue.relowner
  LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON timetable_drafts TO %I', queue_writer);
  END LOOP;
END
$$;
