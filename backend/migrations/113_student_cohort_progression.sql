-- Student progression is anchored to the intake cohort, not a semester row.
ALTER TABLE people ADD COLUMN IF NOT EXISTS enrollment_year SMALLINT;
ALTER TABLE people ADD COLUMN IF NOT EXISTS intake_term TEXT NOT NULL DEFAULT 'fall';
ALTER TABLE people ADD COLUMN IF NOT EXISTS expected_completion_year SMALLINT
  GENERATED ALWAYS AS (enrollment_year + 4) STORED;

ALTER TABLE people DROP CONSTRAINT IF EXISTS people_enrollment_year_check;
ALTER TABLE people ADD CONSTRAINT people_enrollment_year_check
  CHECK (enrollment_year IS NULL OR enrollment_year BETWEEN 2000 AND 2100);
ALTER TABLE people DROP CONSTRAINT IF EXISTS people_intake_term_check;
ALTER TABLE people ADD CONSTRAINT people_intake_term_check
  CHECK (intake_term IN ('fall', 'spring'));

UPDATE people
   SET enrollment_year = 2000 + substring(registration_number FROM '^([0-9]{2})')::smallint
 WHERE person_type='student' AND enrollment_year IS NULL
   AND registration_number ~ '^[0-9]{2}';

CREATE INDEX IF NOT EXISTS people_student_cohort_idx
  ON people(organization_id,department_id,batch_number,enrollment_year)
  WHERE person_type='student' AND archived_at IS NULL;
