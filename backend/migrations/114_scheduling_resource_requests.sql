CREATE TABLE IF NOT EXISTS scheduling_resource_requests (
  id UUID PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  requesting_department_id UUID NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  owning_department_id UUID NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  requested_by_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  decided_by_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  decision_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at TIMESTAMPTZ,
  CHECK (requesting_department_id <> owning_department_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS scheduling_resource_requests_pending_idx
  ON scheduling_resource_requests(requesting_department_id, room_id)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS scheduling_resource_requests_incoming_idx
  ON scheduling_resource_requests(owning_department_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS scheduling_resource_requests_outgoing_idx
  ON scheduling_resource_requests(requesting_department_id, status, created_at DESC);
