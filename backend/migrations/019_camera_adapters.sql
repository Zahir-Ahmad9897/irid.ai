ALTER TABLE cameras DROP CONSTRAINT IF EXISTS cameras_source_type_check;
ALTER TABLE cameras ADD CONSTRAINT cameras_source_type_check
    CHECK (source_type IN ('browser', 'rtsp', 'http', 'sdk'));

ALTER TABLE cameras ADD COLUMN IF NOT EXISTS sdk_provider TEXT;
ALTER TABLE cameras ADD COLUMN IF NOT EXISTS device_identifier TEXT;
ALTER TABLE cameras ADD COLUMN IF NOT EXISTS processing_profile TEXT NOT NULL DEFAULT 'scrfd_security';
ALTER TABLE cameras ADD COLUMN IF NOT EXISTS adapter_state TEXT NOT NULL DEFAULT 'configured';

UPDATE cameras
   SET processing_profile = CASE WHEN purpose = 'attendance' THEN 'scrfd_minifasnet' ELSE 'scrfd_security' END,
       adapter_state = CASE WHEN source_type = 'browser' THEN 'ready' ELSE 'configured' END;

ALTER TABLE cameras DROP CONSTRAINT IF EXISTS cameras_processing_profile_check;
ALTER TABLE cameras ADD CONSTRAINT cameras_processing_profile_check CHECK (
    (purpose = 'attendance' AND processing_profile = 'scrfd_minifasnet')
    OR (purpose <> 'attendance' AND processing_profile = 'scrfd_security')
);

ALTER TABLE cameras DROP CONSTRAINT IF EXISTS cameras_adapter_state_check;
ALTER TABLE cameras ADD CONSTRAINT cameras_adapter_state_check
    CHECK (adapter_state IN ('configured', 'ready', 'offline', 'error'));

ALTER TABLE cameras DROP CONSTRAINT IF EXISTS cameras_sdk_metadata_check;
ALTER TABLE cameras ADD CONSTRAINT cameras_sdk_metadata_check CHECK (
    source_type <> 'sdk' OR (sdk_provider IS NOT NULL AND device_identifier IS NOT NULL)
);
