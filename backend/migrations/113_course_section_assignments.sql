CREATE TABLE IF NOT EXISTS course_section_assignments (
    organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    department_id UUID NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
    course_id UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    section_id UUID NOT NULL REFERENCES academic_sections(id) ON DELETE CASCADE,
    teacher_id UUID NOT NULL REFERENCES teachers(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    archived_at TIMESTAMPTZ,
    PRIMARY KEY (course_id, section_id)
);

CREATE INDEX IF NOT EXISTS course_section_assignments_scope_idx
    ON course_section_assignments (organization_id, department_id, section_id)
    WHERE archived_at IS NULL;

CREATE INDEX IF NOT EXISTS course_section_assignments_teacher_idx
    ON course_section_assignments (organization_id, teacher_id)
    WHERE archived_at IS NULL;
