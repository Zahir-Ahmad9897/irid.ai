-- FR-SAAS-LIMITS-001: enforce the subscription limits maxUsers (organization
-- members) and maxCourses (active courses). Before this migration both could be
-- configured on organization_entitlements but nothing checked them.
-- The application checks first to give a clear message; these triggers are the
-- authoritative backstop for every write path (Better Auth addMember,
-- invitations, imports) and are race-safe through a per-organization advisory
-- lock. No active limit configured means unlimited, as for maxCameras and
-- maxIdentities.

CREATE OR REPLACE FUNCTION subscription_limit_value(p_organization_id text, p_key text)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT MAX((limits->>p_key)::integer)
  FROM organization_entitlements
  WHERE organization_id = p_organization_id
    AND status = 'active'
    AND starts_at <= NOW()
    AND (ends_at IS NULL OR ends_at > NOW())
    AND limits ? p_key
$$;

CREATE OR REPLACE FUNCTION enforce_member_seat_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  seat_limit integer;
  used integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('seat-quota:' || NEW."organizationId"));
  seat_limit := subscription_limit_value(NEW."organizationId", 'maxUsers');
  IF seat_limit IS NULL THEN RETURN NEW; END IF;
  SELECT COUNT(*) INTO used FROM member WHERE "organizationId" = NEW."organizationId";
  IF used >= seat_limit THEN
    RAISE EXCEPTION 'SUBSCRIPTION_LIMIT maxUsers: the subscription allows % users and % are in use.', seat_limit, used
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS member_seat_limit ON member;
CREATE TRIGGER member_seat_limit
  BEFORE INSERT ON member
  FOR EACH ROW EXECUTE FUNCTION enforce_member_seat_limit();

CREATE OR REPLACE FUNCTION enforce_course_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  course_limit integer;
  used integer;
BEGIN
  IF NEW.archived_at IS NOT NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.archived_at IS NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('course-quota:' || NEW.organization_id::text));
  course_limit := subscription_limit_value(NEW.organization_id::text, 'maxCourses');
  IF course_limit IS NULL THEN RETURN NEW; END IF;
  SELECT COUNT(*) INTO used FROM courses WHERE organization_id = NEW.organization_id AND archived_at IS NULL AND id <> NEW.id;
  IF used >= course_limit THEN
    RAISE EXCEPTION 'SUBSCRIPTION_LIMIT maxCourses: the subscription allows % active courses and % are in use.', course_limit, used
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS course_limit ON courses;
CREATE TRIGGER course_limit
  BEFORE INSERT OR UPDATE OF archived_at ON courses
  FOR EACH ROW EXECUTE FUNCTION enforce_course_limit();
