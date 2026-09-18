ALTER TABLE system_logs ADD COLUMN IF NOT EXISTS liveness_status TEXT;
ALTER TABLE system_logs ADD COLUMN IF NOT EXISTS liveness_score DOUBLE PRECISION;
ALTER TABLE system_logs ADD COLUMN IF NOT EXISTS liveness_model TEXT;
ALTER TABLE system_logs ADD COLUMN IF NOT EXISTS liveness_frames INTEGER;

ALTER TABLE system_logs DROP CONSTRAINT IF EXISTS system_logs_liveness_status_check;
ALTER TABLE system_logs ADD CONSTRAINT system_logs_liveness_status_check
  CHECK (liveness_status IS NULL OR liveness_status IN ('live', 'spoof', 'uncertain'));
ALTER TABLE system_logs DROP CONSTRAINT IF EXISTS system_logs_liveness_score_check;
ALTER TABLE system_logs ADD CONSTRAINT system_logs_liveness_score_check
  CHECK (liveness_score IS NULL OR liveness_score BETWEEN 0 AND 1);
ALTER TABLE system_logs DROP CONSTRAINT IF EXISTS system_logs_liveness_frames_check;
ALTER TABLE system_logs ADD CONSTRAINT system_logs_liveness_frames_check
  CHECK (liveness_frames IS NULL OR liveness_frames >= 0);
