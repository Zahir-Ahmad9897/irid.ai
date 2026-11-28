ALTER TABLE obe_agent_workflows
  ADD COLUMN IF NOT EXISTS agent_version TEXT,
  ADD COLUMN IF NOT EXISTS prompt_version TEXT,
  ADD COLUMN IF NOT EXISTS model_provider TEXT,
  ADD COLUMN IF NOT EXISTS model_name TEXT,
  ADD COLUMN IF NOT EXISTS calculation_version TEXT,
  ADD COLUMN IF NOT EXISTS policy_version INTEGER;

COMMENT ON COLUMN obe_agent_workflows.prompt_version IS
  'Immutable prompt-contract version used for this analysis.';
COMMENT ON COLUMN obe_agent_workflows.calculation_version IS
  'Deterministic attainment calculation version used to prepare aggregate evidence.';
