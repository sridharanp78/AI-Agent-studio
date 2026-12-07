-- 002_legacy_workspace_backfill.sql
-- Copy the existing single-tenant application state into a reserved workspace.
-- The original app_state row is retained and remains the live runtime source
-- until a later, separately tested repository cutover.
-- Requires 001_identity_foundation.sql. Apply only after a verified backup.

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM schema_migrations WHERE version = '001_identity_foundation'
  ) THEN
    RAISE EXCEPTION '001_identity_foundation must be applied before 002_legacy_workspace_backfill';
  END IF;
END $$;

-- Match the existing server bootstrap so the migration also works before the
-- app has ever initialized its global state table.
CREATE TABLE IF NOT EXISTS app_state (
  id integer PRIMARY KEY CHECK (id = 1),
  payload jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO workspaces (id, name, status)
VALUES ('00000000-0000-4000-8000-000000000001', 'Default workspace', 'active')
ON CONFLICT (id) DO NOTHING;

-- Copy, do not move, the current global state. This preserves the running app's
-- source of truth and makes this migration safe to roll back before cutover.
INSERT INTO workspace_state (workspace_id, payload)
SELECT '00000000-0000-4000-8000-000000000001', payload
FROM app_state
WHERE id = 1
ON CONFLICT (workspace_id) DO NOTHING;

-- Knowledge records are independently persisted. Assign unowned documents to
-- the legacy workspace without changing their metadata or chunks.
UPDATE knowledge_documents
SET workspace_id = '00000000-0000-4000-8000-000000000001'
WHERE workspace_id IS NULL;

INSERT INTO schema_migrations (version)
VALUES ('002_legacy_workspace_backfill')
ON CONFLICT (version) DO NOTHING;

COMMIT;
