CREATE TABLE IF NOT EXISTS organization_entitlements (
    organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    module_key TEXT NOT NULL CHECK (module_key IN ('security', 'attendance_beta')),
    status TEXT NOT NULL CHECK (status IN ('active', 'suspended', 'expired')),
    starts_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ends_at TIMESTAMPTZ,
    changed_by_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
    changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (organization_id, module_key),
    CHECK (ends_at IS NULL OR ends_at > starts_at)
);

CREATE TABLE IF NOT EXISTS platform_subscription_audit (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    actor_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
    module_key TEXT NOT NULL CHECK (module_key IN ('security', 'attendance_beta')),
    previous_status TEXT,
    new_status TEXT NOT NULL CHECK (new_status IN ('active', 'suspended', 'expired')),
    changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS rooms (
    id UUID PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    department_id UUID NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    capacity INTEGER CHECK (capacity IS NULL OR capacity > 0),
    archived_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (organization_id, code)
);

ALTER TABLE cameras ADD COLUMN IF NOT EXISTS room_id UUID REFERENCES rooms(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS cameras_one_attendance_per_room_idx
    ON cameras (room_id) WHERE room_id IS NOT NULL AND archived_at IS NULL AND enabled;

CREATE TABLE IF NOT EXISTS academic_semesters (
    id UUID PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    department_id UUID NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    starts_on DATE NOT NULL,
    ends_on DATE NOT NULL,
    archived_at TIMESTAMPTZ,
    CHECK (ends_on >= starts_on),
    UNIQUE (department_id, name)
);

CREATE TABLE IF NOT EXISTS courses (
    id UUID PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    department_id UUID NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    title TEXT NOT NULL,
    archived_at TIMESTAMPTZ,
    UNIQUE (department_id, code)
);

CREATE TABLE IF NOT EXISTS teachers (
    id UUID PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    department_id UUID NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
    person_id UUID NOT NULL REFERENCES people(id) ON DELETE RESTRICT,
    user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
    archived_at TIMESTAMPTZ,
    UNIQUE (organization_id, person_id),
    UNIQUE (organization_id, user_id)
);

CREATE TABLE IF NOT EXISTS course_offerings (
    id UUID PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    department_id UUID NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
    course_id UUID NOT NULL REFERENCES courses(id) ON DELETE RESTRICT,
    semester_id UUID NOT NULL REFERENCES academic_semesters(id) ON DELETE RESTRICT,
    teacher_id UUID NOT NULL REFERENCES teachers(id) ON DELETE RESTRICT,
    archived_at TIMESTAMPTZ,
    UNIQUE (course_id, semester_id, teacher_id)
);

CREATE TABLE IF NOT EXISTS course_enrollments (
    offering_id UUID NOT NULL REFERENCES course_offerings(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES people(id) ON DELETE RESTRICT,
    enrolled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    dropped_at TIMESTAMPTZ,
    PRIMARY KEY (offering_id, student_id),
    CHECK (dropped_at IS NULL OR dropped_at >= enrolled_at)
);

CREATE TABLE IF NOT EXISTS timetable_entries (
    id UUID PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    department_id UUID NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
    offering_id UUID NOT NULL REFERENCES course_offerings(id) ON DELETE CASCADE,
    room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE RESTRICT,
    day_of_week SMALLINT NOT NULL CHECK (day_of_week BETWEEN 1 AND 7),
    start_time TIME NOT NULL,
    end_time TIME NOT NULL,
    effective_from DATE NOT NULL,
    effective_until DATE,
    archived_at TIMESTAMPTZ,
    CHECK (end_time > start_time),
    CHECK (effective_until IS NULL OR effective_until >= effective_from)
);

CREATE TABLE IF NOT EXISTS class_sessions (
    id UUID PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    department_id UUID NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
    timetable_entry_id UUID NOT NULL REFERENCES timetable_entries(id) ON DELETE RESTRICT,
    teacher_id UUID NOT NULL REFERENCES teachers(id) ON DELETE RESTRICT,
    scheduled_room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE RESTRICT,
    actual_room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE RESTRICT,
    camera_id UUID REFERENCES cameras(id) ON DELETE RESTRICT,
    scheduled_start TIMESTAMPTZ NOT NULL,
    scheduled_end TIMESTAMPTZ NOT NULL,
    actual_start TIMESTAMPTZ,
    actual_end TIMESTAMPTZ,
    state TEXT NOT NULL CHECK (state IN ('scheduled', 'active', 'review', 'finalized', 'cancelled')),
    override_reason TEXT,
    started_by_user_id TEXT REFERENCES "user"(id) ON DELETE RESTRICT,
    ended_by_user_id TEXT REFERENCES "user"(id) ON DELETE RESTRICT,
    finalized_by_user_id TEXT REFERENCES "user"(id) ON DELETE RESTRICT,
    finalized_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (timetable_entry_id, scheduled_start),
    CHECK (scheduled_end > scheduled_start),
    CHECK (actual_end IS NULL OR actual_start IS NOT NULL),
    CHECK (actual_end IS NULL OR actual_end > actual_start),
    CHECK (state <> 'finalized' OR (finalized_at IS NOT NULL AND finalized_by_user_id IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS attendance_records (
    session_id UUID NOT NULL REFERENCES class_sessions(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES people(id) ON DELETE RESTRICT,
    status TEXT NOT NULL CHECK (status IN ('unresolved', 'present', 'absent', 'late', 'excused')),
    evidence_status TEXT NOT NULL CHECK (evidence_status IN ('not_seen', 'live_match', 'uncertain', 'face_unavailable', 'manual')),
    first_seen_at TIMESTAMPTZ,
    last_seen_at TIMESTAMPTZ,
    best_similarity DOUBLE PRECISION CHECK (best_similarity BETWEEN -1 AND 1),
    reviewed_by_user_id TEXT REFERENCES "user"(id) ON DELETE RESTRICT,
    review_reason TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (session_id, student_id),
    CHECK (status = 'unresolved' OR reviewed_by_user_id IS NOT NULL OR evidence_status = 'live_match')
);

CREATE TABLE IF NOT EXISTS tenant_audit_events (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    department_id UUID REFERENCES departments(id) ON DELETE SET NULL,
    actor_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    before_values JSONB,
    after_values JSONB,
    reason TEXT,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS entitlements_status_idx ON organization_entitlements (module_key, status, ends_at);
CREATE INDEX IF NOT EXISTS platform_subscription_audit_idx ON platform_subscription_audit (organization_id, changed_at DESC);
CREATE INDEX IF NOT EXISTS rooms_department_idx ON rooms (organization_id, department_id) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS timetable_resolution_idx ON timetable_entries (organization_id, day_of_week, effective_from, effective_until) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS class_sessions_teacher_idx ON class_sessions (teacher_id, scheduled_start DESC);
CREATE INDEX IF NOT EXISTS attendance_review_idx ON attendance_records (session_id, status, evidence_status);
CREATE INDEX IF NOT EXISTS tenant_audit_scope_idx ON tenant_audit_events (organization_id, department_id, occurred_at DESC);
