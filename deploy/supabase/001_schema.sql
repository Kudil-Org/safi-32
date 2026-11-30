-- SOW 032 Supabase Postgres Operational Index Schema + RLS

CREATE TABLE IF NOT EXISTS identity_mappings (
  auth_user_id UUID PRIMARY KEY,
  owner_guid TEXT NOT NULL UNIQUE,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS templates (
  guid TEXT PRIMARY KEY,
  owner_guid TEXT NOT NULL,
  parent_template_guid TEXT REFERENCES templates(guid),
  name TEXT NOT NULL,
  schema JSONB NOT NULL,
  template_json JSONB NOT NULL,
  source_uri TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  is_root BOOLEAN NOT NULL DEFAULT FALSE,
  s3_key TEXT NOT NULL,
  s3_version_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status = 'complete'),
  created_at_utc TIMESTAMPTZ NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_single_root_template ON templates (is_root) WHERE is_root = TRUE;

CREATE TABLE IF NOT EXISTS instances (
  guid TEXT PRIMARY KEY,
  template_guid TEXT NOT NULL REFERENCES templates(guid),
  owner_guid TEXT NOT NULL,
  configuration JSONB NOT NULL,
  projection JSONB NOT NULL,
  content_hash TEXT NOT NULL,
  location TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  s3_key TEXT NOT NULL,
  s3_version_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status = 'complete'),
  created_at_utc TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS history (
  guid TEXT PRIMARY KEY,
  target_guid TEXT NOT NULL,
  target_type TEXT NOT NULL CHECK (target_type IN ('root', 'template', 'instance')),
  event_type TEXT NOT NULL,
  actor_guid TEXT NOT NULL,
  request_key TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  s3_key TEXT,
  s3_version_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'complete', 'failed')),
  detail JSONB,
  created_at_utc TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS pending_journal (
  idempotency_key TEXT PRIMARY KEY,
  operation TEXT NOT NULL CHECK (operation IN ('bootstrap', 'register_template', 'register_instance')),
  guid TEXT NOT NULL UNIQUE,
  owner_guid TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  envelope JSONB NOT NULL,
  s3_key TEXT,
  s3_version_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'archived', 'complete', 'failed')),
  created_at_utc TIMESTAMPTZ NOT NULL,
  updated_at_utc TIMESTAMPTZ NOT NULL
);

-- Enable Row Level Security
ALTER TABLE identity_mappings ENABLE ROW LEVEL SECURITY;
ALTER TABLE templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE instances ENABLE ROW LEVEL SECURITY;
ALTER TABLE history ENABLE ROW LEVEL SECURITY;
ALTER TABLE pending_journal ENABLE ROW LEVEL SECURITY;

-- Restrict authenticated user reads to owned records (plus Root Template); block all direct client writes
CREATE POLICY templates_select_own ON templates
  FOR SELECT TO authenticated
  USING (
    is_root = TRUE OR owner_guid IN (
      SELECT owner_guid FROM identity_mappings WHERE auth_user_id = auth.uid()
    )
  );

CREATE POLICY instances_select_own ON instances
  FOR SELECT TO authenticated
  USING (
    owner_guid IN (
      SELECT owner_guid FROM identity_mappings WHERE auth_user_id = auth.uid()
    )
  );

CREATE POLICY history_select_own ON history
  FOR SELECT TO authenticated
  USING (
    actor_guid IN (
      SELECT owner_guid FROM identity_mappings WHERE auth_user_id = auth.uid()
    )
  );
