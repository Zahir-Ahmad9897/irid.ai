ALTER TABLE obe_agent_workflows
  ADD COLUMN IF NOT EXISTS correlation_id UUID,
  ADD COLUMN IF NOT EXISTS input_hash TEXT,
  ADD COLUMN IF NOT EXISTS duration_ms INTEGER;

ALTER TABLE obe_agent_workflows
  ADD CONSTRAINT obe_agent_input_hash_format CHECK (input_hash IS NULL OR input_hash ~ '^[a-f0-9]{64}$'),
  ADD CONSTRAINT obe_agent_duration_nonnegative CHECK (duration_ms IS NULL OR duration_ms >= 0);

CREATE UNIQUE INDEX obe_agent_workflow_correlation_idx
  ON obe_agent_workflows(correlation_id) WHERE correlation_id IS NOT NULL;
