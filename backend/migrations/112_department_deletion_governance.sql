CREATE TABLE IF NOT EXISTS department_deletion_requests (
    id UUID PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    department_id UUID REFERENCES departments(id) ON DELETE SET NULL,
    department_name TEXT NOT NULL,
    department_code TEXT NOT NULL,
    requested_by_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
    reason TEXT NOT NULL CHECK (char_length(trim(reason)) BETWEEN 10 AND 500),
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending','rejected','approved','processing','completed','failed')),
    requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    resolved_at TIMESTAMPTZ,
    failure_message TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS department_deletion_one_open_request_idx
    ON department_deletion_requests(department_id)
    WHERE status IN ('pending','approved','processing');

CREATE TABLE IF NOT EXISTS department_deletion_approvals (
    request_id UUID NOT NULL REFERENCES department_deletion_requests(id) ON DELETE CASCADE,
    approver_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
    decision TEXT NOT NULL DEFAULT 'pending' CHECK (decision IN ('pending','approved','rejected')),
    decided_at TIMESTAMPTZ,
    PRIMARY KEY (request_id, approver_user_id)
);

CREATE INDEX IF NOT EXISTS department_deletion_requests_org_idx
    ON department_deletion_requests(organization_id, requested_at DESC);
