-- Edge-to-central recognition (SRS: SSMS Edge-Central Integration).
-- Edge devices authenticate with a per-device secret (stored only as SHA-256).
-- Events hold decisions and similarity scores only: no images, no embeddings.

CREATE TABLE IF NOT EXISTS edge_devices (
    id UUID PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    camera_id UUID NOT NULL REFERENCES cameras(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
    secret_hash TEXT NOT NULL CHECK (char_length(secret_hash) = 64),
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    revoked_at TIMESTAMPTZ,
    last_seen_at TIMESTAMPTZ,
    health JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_by_user_id TEXT REFERENCES "user"(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (enabled OR revoked_at IS NOT NULL)
);
-- One active device per camera; revoked devices stay for the audit trail.
CREATE UNIQUE INDEX IF NOT EXISTS edge_devices_active_camera_idx
    ON edge_devices (camera_id) WHERE enabled;

CREATE TABLE IF NOT EXISTS edge_camera_policies (
    camera_id UUID PRIMARY KEY REFERENCES cameras(id) ON DELETE CASCADE,
    organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    t_high DOUBLE PRECISION NOT NULL DEFAULT 0.40 CHECK (t_high BETWEEN 0.3 AND 0.8),
    t_low DOUBLE PRECISION NOT NULL DEFAULT 0.28,
    margin DOUBLE PRECISION NOT NULL DEFAULT 0.05 CHECK (margin BETWEEN 0 AND 0.3),
    night_t_high DOUBLE PRECISION CHECK (night_t_high BETWEEN 0.3 AND 0.8),
    night_t_low DOUBLE PRECISION,
    night_margin DOUBLE PRECISION CHECK (night_margin BETWEEN 0 AND 0.3),
    restricted BOOLEAN NOT NULL DEFAULT FALSE,
    alert_start TIME NOT NULL DEFAULT '22:00',
    alert_end TIME NOT NULL DEFAULT '06:00',
    -- New cameras log only until thresholds are calibrated (SRS test T-08).
    shadow_mode BOOLEAN NOT NULL DEFAULT TRUE,
    updated_by_user_id TEXT REFERENCES "user"(id) ON DELETE RESTRICT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (t_low >= 0 AND t_low < t_high),
    CHECK ((night_t_high IS NULL AND night_t_low IS NULL AND night_margin IS NULL)
        OR (night_t_high IS NOT NULL AND night_t_low IS NOT NULL AND night_margin IS NOT NULL
            AND night_t_low >= 0 AND night_t_low < night_t_high))
);

CREATE TABLE IF NOT EXISTS recognition_events (
    id UUID PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    camera_id UUID REFERENCES cameras(id) ON DELETE SET NULL,
    department_id UUID REFERENCES departments(id) ON DELETE SET NULL,
    track_id TEXT NOT NULL CHECK (char_length(track_id) BETWEEN 1 AND 64),
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    outcome TEXT NOT NULL CHECK (outcome IN ('known', 'unknown', 'review', 'spoof_suspected')),
    -- Identity erasure removes the person's events as well.
    person_id UUID REFERENCES people(id) ON DELETE CASCADE,
    display_name TEXT,
    temp_id TEXT CHECK (temp_id IS NULL OR char_length(temp_id) <= 16),
    similarity DOUBLE PRECISION CHECK (similarity BETWEEN -1 AND 1),
    margin DOUBLE PRECISION,
    embedding_quality DOUBLE PRECISION,
    liveness TEXT CHECK (liveness IN ('live', 'spoof', 'uncertain')),
    night_mode BOOLEAN NOT NULL DEFAULT FALSE,
    alert BOOLEAN NOT NULL DEFAULT FALSE,
    attendance_session_id UUID REFERENCES class_sessions(id) ON DELETE SET NULL,
    attendance_marked BOOLEAN NOT NULL DEFAULT FALSE,
    review_state TEXT NOT NULL DEFAULT 'none'
        CHECK (review_state IN ('none', 'pending', 'confirmed', 'rejected', 'reassigned')),
    reviewed_by_user_id TEXT REFERENCES "user"(id) ON DELETE RESTRICT,
    reviewed_at TIMESTAMPTZ,
    review_note TEXT CHECK (review_note IS NULL OR char_length(review_note) <= 500),
    captured_at TIMESTAMPTZ NOT NULL,
    decided_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (outcome = 'known' OR person_id IS NULL OR review_state = 'reassigned'),
    CHECK ((review_state IN ('none', 'pending')) = (reviewed_at IS NULL))
);
CREATE INDEX IF NOT EXISTS recognition_events_timeline_idx
    ON recognition_events (organization_id, decided_at DESC);
CREATE INDEX IF NOT EXISTS recognition_events_camera_idx
    ON recognition_events (organization_id, camera_id, decided_at DESC);
CREATE INDEX IF NOT EXISTS recognition_events_review_idx
    ON recognition_events (organization_id, decided_at DESC) WHERE review_state = 'pending';

-- Idempotency for at-least-once delivery from edge spools (SRS FR-LINK-002).
CREATE TABLE IF NOT EXISTS edge_messages (
    message_id UUID PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    device_id UUID NOT NULL REFERENCES edge_devices(id) ON DELETE CASCADE,
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS edge_messages_received_idx ON edge_messages (received_at);

ALTER TABLE organization_retention_policies
    ADD COLUMN IF NOT EXISTS recognition_event_days INTEGER NOT NULL DEFAULT 365
    CHECK (recognition_event_days BETWEEN 1 AND 3650);

-- Tables created after 134 do not get its automatic policies: apply the same
-- fail-closed tenant guard and cross-tenant reference guards explicitly.
DO $$
DECLARE name TEXT;
BEGIN
  FOREACH name IN ARRAY ARRAY['edge_devices', 'edge_camera_policies', 'recognition_events', 'edge_messages']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', name);
    EXECUTE format('DROP POLICY IF EXISTS iridai_scope_guard ON %I', name);
    EXECUTE format('DROP POLICY IF EXISTS iridai_scoped_access ON %I', name);
    EXECUTE format('CREATE POLICY iridai_scope_guard ON %I AS RESTRICTIVE FOR ALL USING (iridai_tenant_matches(organization_id::text)) WITH CHECK (iridai_tenant_matches(organization_id::text))', name);
    EXECUTE format('CREATE POLICY iridai_scoped_access ON %I FOR ALL USING (iridai_tenant_matches(organization_id::text)) WITH CHECK (iridai_tenant_matches(organization_id::text))', name);
  END LOOP;
END $$;

DROP POLICY IF EXISTS iridai_reference_guard ON edge_devices;
CREATE POLICY iridai_reference_guard ON edge_devices AS RESTRICTIVE FOR ALL
  USING (iridai_reference_in_scope('public.cameras'::regclass, 'id', camera_id::text, 'organization_id'))
  WITH CHECK (iridai_reference_in_scope('public.cameras'::regclass, 'id', camera_id::text, 'organization_id'));

DROP POLICY IF EXISTS iridai_reference_guard ON edge_camera_policies;
CREATE POLICY iridai_reference_guard ON edge_camera_policies AS RESTRICTIVE FOR ALL
  USING (iridai_reference_in_scope('public.cameras'::regclass, 'id', camera_id::text, 'organization_id'))
  WITH CHECK (iridai_reference_in_scope('public.cameras'::regclass, 'id', camera_id::text, 'organization_id'));

DROP POLICY IF EXISTS iridai_reference_guard ON recognition_events;
CREATE POLICY iridai_reference_guard ON recognition_events AS RESTRICTIVE FOR ALL
  USING (iridai_reference_in_scope('public.cameras'::regclass, 'id', camera_id::text, 'organization_id')
     AND iridai_reference_in_scope('public.people'::regclass, 'id', person_id::text, 'organization_id')
     AND iridai_reference_in_scope('public.class_sessions'::regclass, 'id', attendance_session_id::text, 'organization_id'))
  WITH CHECK (iridai_reference_in_scope('public.cameras'::regclass, 'id', camera_id::text, 'organization_id')
     AND iridai_reference_in_scope('public.people'::regclass, 'id', person_id::text, 'organization_id')
     AND iridai_reference_in_scope('public.class_sessions'::regclass, 'id', attendance_session_id::text, 'organization_id'));

DROP POLICY IF EXISTS iridai_reference_guard ON edge_messages;
CREATE POLICY iridai_reference_guard ON edge_messages AS RESTRICTIVE FOR ALL
  USING (iridai_reference_in_scope('public.edge_devices'::regclass, 'id', device_id::text, 'organization_id'))
  WITH CHECK (iridai_reference_in_scope('public.edge_devices'::regclass, 'id', device_id::text, 'organization_id'));
