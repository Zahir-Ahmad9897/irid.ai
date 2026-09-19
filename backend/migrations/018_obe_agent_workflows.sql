CREATE TABLE obe_agent_workflows (
 id UUID PRIMARY KEY,
 organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
 department_id UUID NOT NULL REFERENCES departments(id),
 offering_id UUID NOT NULL REFERENCES course_offerings(id) ON DELETE CASCADE,
 requested_by_user_id TEXT NOT NULL REFERENCES "user"(id),
 reviewed_by_user_id TEXT REFERENCES "user"(id),
 workflow_type TEXT NOT NULL CHECK (workflow_type IN ('course_review','accreditation_review')),
 state TEXT NOT NULL DEFAULT 'awaiting_review' CHECK (state IN ('awaiting_review','approved','rejected')),
 source_revision INTEGER NOT NULL CHECK (source_revision > 0),
 input_snapshot JSONB NOT NULL,
 agent_results JSONB NOT NULL,
 decision_reason TEXT,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 reviewed_at TIMESTAMPTZ,
 CONSTRAINT obe_agent_review_consistency CHECK (
   (state='awaiting_review' AND reviewed_by_user_id IS NULL AND reviewed_at IS NULL)
   OR (state IN ('approved','rejected') AND reviewed_by_user_id IS NOT NULL AND reviewed_at IS NOT NULL AND decision_reason IS NOT NULL)
 )
);
CREATE INDEX obe_agent_workflow_scope_idx
 ON obe_agent_workflows(organization_id, offering_id, created_at DESC);

