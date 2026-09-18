ALTER TABLE people ADD COLUMN IF NOT EXISTS semester_id UUID REFERENCES academic_semesters(id) ON DELETE RESTRICT;
ALTER TABLE people ADD COLUMN IF NOT EXISTS batch_number TEXT;

CREATE TABLE IF NOT EXISTS assessment_scores (
    offering_id UUID NOT NULL REFERENCES course_offerings(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES people(id) ON DELETE RESTRICT,
    component_code TEXT NOT NULL CHECK (component_code IN ('quiz1','quiz2','quiz3','quiz4','assignment1','assignment2','assignment3','assignment4','mid','final')),
    score NUMERIC(6,2) NOT NULL CHECK (score >= 0),
    max_score NUMERIC(6,2) NOT NULL CHECK (max_score > 0),
    updated_by_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (offering_id, student_id, component_code),
    CHECK ((component_code LIKE 'quiz%' AND max_score = 2.5 AND score <= 2.5) OR (component_code LIKE 'assignment%' AND max_score = 3 AND score <= 3) OR (component_code = 'mid' AND max_score = 25 AND score <= 25) OR (component_code = 'final' AND max_score = 50 AND score <= 50))
);

CREATE INDEX IF NOT EXISTS assessment_scores_offering_idx ON assessment_scores (offering_id, student_id);
