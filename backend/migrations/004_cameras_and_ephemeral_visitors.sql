CREATE TABLE IF NOT EXISTS cameras (
    id UUID PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    department_id UUID REFERENCES departments(id) ON DELETE SET NULL,
    name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
    location TEXT NOT NULL CHECK (char_length(location) BETWEEN 1 AND 160),
    purpose TEXT NOT NULL CHECK (purpose IN ('entrance', 'interior', 'exit')),
    source_type TEXT NOT NULL CHECK (source_type IN ('browser', 'rtsp')),
    connection_secret BYTEA,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    last_tested_at TIMESTAMPTZ,
    last_test_status TEXT CHECK (last_test_status IN ('success', 'failed')),
    archived_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (organization_id, name)
);

CREATE TABLE IF NOT EXISTS temporary_visitors (
    id UUID PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    public_id TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('inside', 'possible_exit', 'exited', 'stale', 'purged')),
    entered_at TIMESTAMPTZ NOT NULL,
    exited_at TIMESTAMPTZ,
    last_seen_at TIMESTAMPTZ NOT NULL,
    last_camera_id UUID REFERENCES cameras(id) ON DELETE SET NULL,
    purge_after TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (organization_id, public_id),
    CHECK ((state <> 'exited') OR exited_at IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS temporary_visitor_events (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    visitor_id UUID NOT NULL REFERENCES temporary_visitors(id) ON DELETE CASCADE,
    camera_id UUID REFERENCES cameras(id) ON DELETE SET NULL,
    event_type TEXT NOT NULL CHECK (event_type IN ('entered', 'seen', 'possible_exit', 'exited', 'stale', 'purged')),
    similarity DOUBLE PRECISION CHECK (similarity BETWEEN -1 AND 1),
    observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS cameras_scope_idx ON cameras (organization_id, purpose) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS temporary_visitors_active_idx ON temporary_visitors (organization_id, state, last_seen_at DESC);
CREATE INDEX IF NOT EXISTS temporary_visitor_events_timeline_idx ON temporary_visitor_events (organization_id, visitor_id, observed_at DESC);
