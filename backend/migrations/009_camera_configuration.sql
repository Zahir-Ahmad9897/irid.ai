ALTER TABLE cameras DROP CONSTRAINT IF EXISTS cameras_purpose_check;
ALTER TABLE cameras ADD CONSTRAINT cameras_purpose_check
    CHECK (purpose IN ('entrance', 'interior', 'exit', 'attendance'));

ALTER TABLE cameras ADD COLUMN IF NOT EXISTS configured_by_user_id TEXT REFERENCES "user"(id) ON DELETE RESTRICT;

ALTER TABLE cameras DROP CONSTRAINT IF EXISTS cameras_purpose_room_check;
ALTER TABLE cameras ADD CONSTRAINT cameras_purpose_room_check CHECK (
    (purpose = 'attendance' AND department_id IS NOT NULL AND room_id IS NOT NULL)
    OR (purpose <> 'attendance' AND room_id IS NULL)
);

CREATE INDEX IF NOT EXISTS cameras_department_idx
    ON cameras (organization_id, department_id, purpose) WHERE archived_at IS NULL;
