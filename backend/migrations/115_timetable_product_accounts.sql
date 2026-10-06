INSERT INTO module_catalog(key,name,description) VALUES
  ('timetable','Auto timetable','Standalone constraint-based timetable generation')
ON CONFLICT(key) DO UPDATE SET name=EXCLUDED.name,description=EXCLUDED.description;

CREATE TABLE IF NOT EXISTS external_timetable_subscriptions (
  user_id TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended')),
  plan TEXT NOT NULL DEFAULT 'alpha' CHECK(plan IN ('alpha','beta','gamma','sigma')),
  changed_by_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS external_timetable_workspaces (
  user_id TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  workspace JSONB NOT NULL DEFAULT '{"departments":[],"semesters":[],"courses":[],"teachers":[],"assignments":[],"rooms":[],"daySettings":{"dayStart":"08:00","dayEnd":"17:00","breakStart":"13:00","breakDurationMinutes":60}}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK(jsonb_typeof(workspace)='object')
);

CREATE TABLE IF NOT EXISTS external_timetable_subscription_audit (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  actor_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  previous_status TEXT,
  new_status TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Every module is open for existing organizations during the requested test
-- period. Platform owners can suspend modules through the entitlement API.
INSERT INTO organization_entitlements(organization_id,module_key,status,changed_by_user_id)
SELECT organization_row.id,module_row.key,'active',actor.id
  FROM organization organization_row
  CROSS JOIN module_catalog module_row
  JOIN LATERAL (
    SELECT member_row."userId" id FROM member member_row
     WHERE member_row."organizationId"=organization_row.id
     ORDER BY member_row."createdAt" LIMIT 1
  ) actor ON TRUE
ON CONFLICT(organization_id,module_key) DO UPDATE
SET status='active',changed_by_user_id=EXCLUDED.changed_by_user_id,changed_at=NOW();
