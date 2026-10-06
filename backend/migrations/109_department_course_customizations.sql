CREATE TABLE IF NOT EXISTS department_course_customizations (
    organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    department_id UUID NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
    course_id UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    title TEXT NOT NULL,
    credit_hours NUMERIC(3,1) NOT NULL CHECK (credit_hours > 0 AND credit_hours <= 12),
    delivery_type TEXT NOT NULL CHECK (delivery_type IN ('lecture', 'lab')),
    updated_by_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (department_id, course_id)
);

CREATE INDEX IF NOT EXISTS department_course_customizations_course_idx
    ON department_course_customizations (organization_id, course_id);
