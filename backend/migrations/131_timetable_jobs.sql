CREATE TABLE timetable_generation_jobs (
  id uuid PRIMARY KEY,
  owner_key text NOT NULL,
  request_key text,
  payload jsonb NOT NULL,
  result jsonb NOT NULL DEFAULT '{"status":"queued"}',
  lease uuid,
  lease_until timestamptz,
  deliveries integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (owner_key, request_key)
);
CREATE INDEX timetable_generation_jobs_status_idx
  ON timetable_generation_jobs ((result->>'status'), created_at);

CREATE TABLE timetable_publications (
  job_id uuid PRIMARY KEY,
  organization_id text NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  semesters uuid[] NOT NULL,
  published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  receipt jsonb NOT NULL
);
CREATE INDEX timetable_publications_scope_idx ON timetable_publications (organization_id, published_at);
