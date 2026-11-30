-- FR-ATTEND-EDGE-010: a room-camera Review event remembers its most likely
-- roster student, so the class teacher can see "possibly <name>" and a reviewer
-- can confirm the right person. Only Review events may carry a candidate; it is
-- not an identification and never marks attendance by itself.
ALTER TABLE recognition_events
  ADD COLUMN IF NOT EXISTS candidate_person_id UUID REFERENCES people(id) ON DELETE CASCADE;

ALTER TABLE recognition_events DROP CONSTRAINT IF EXISTS recognition_events_candidate_review_check;
ALTER TABLE recognition_events ADD CONSTRAINT recognition_events_candidate_review_check
  CHECK (candidate_person_id IS NULL OR outcome = 'review');

-- Same tenant guard as person_id (migration 135), as a separate restrictive policy.
DROP POLICY IF EXISTS iridai_candidate_reference_guard ON recognition_events;
CREATE POLICY iridai_candidate_reference_guard ON recognition_events AS RESTRICTIVE FOR ALL
  USING (iridai_reference_in_scope('public.people'::regclass, 'id', candidate_person_id::text, 'organization_id'))
  WITH CHECK (iridai_reference_in_scope('public.people'::regclass, 'id', candidate_person_id::text, 'organization_id'));
