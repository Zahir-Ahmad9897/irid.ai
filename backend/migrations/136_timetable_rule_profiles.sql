-- Organization timetable rule profile (rule catalog v1).
-- Stores only the organization's chosen preset and its changes from that preset;
-- NULL means the default preset. Validated by the timetable service before saving.
ALTER TABLE organization_settings ADD COLUMN IF NOT EXISTS timetable_rule_profile JSONB;
ALTER TABLE organization_settings DROP CONSTRAINT IF EXISTS organization_settings_rule_profile_shape;
ALTER TABLE organization_settings ADD CONSTRAINT organization_settings_rule_profile_shape CHECK (
    timetable_rule_profile IS NULL
    OR (jsonb_typeof(timetable_rule_profile) = 'object'
        AND jsonb_typeof(timetable_rule_profile -> 'rules') = 'object'
        AND pg_column_size(timetable_rule_profile) <= 65536)
);
