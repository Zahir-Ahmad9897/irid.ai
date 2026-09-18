ALTER TABLE courses ADD COLUMN IF NOT EXISTS credit_hours NUMERIC(3,1);
ALTER TABLE courses DROP CONSTRAINT IF EXISTS courses_credit_hours_check;
ALTER TABLE courses ADD CONSTRAINT courses_credit_hours_check CHECK (credit_hours > 0 AND credit_hours <= 12);

ALTER TABLE teachers ADD COLUMN IF NOT EXISTS specialization TEXT;

CREATE INDEX IF NOT EXISTS courses_search_idx
    ON courses (department_id, code, title) WHERE archived_at IS NULL;
