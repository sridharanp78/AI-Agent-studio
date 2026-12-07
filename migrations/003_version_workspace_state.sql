-- 003_version_workspace_state.sql
-- Add optimistic concurrency to workspace state so concurrent requests cannot
-- silently overwrite each other's changes during the multi-tenant cutover.
-- Requires migrations 001 and 002. Apply only after a verified backup.

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM schema_migrations WHERE version = '002_legacy_workspace_backfill'
  ) THEN
    RAISE EXCEPTION '002_legacy_workspace_backfill must be applied before 003_version_workspace_state';
  END IF;
END $$;

ALTER TABLE workspace_state
  ADD COLUMN IF NOT EXISTS version bigint NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'workspace_state_version_positive'
      AND conrelid = 'workspace_state'::regclass
  ) THEN
    ALTER TABLE workspace_state
      ADD CONSTRAINT workspace_state_version_positive CHECK (version > 0);
  END IF;
END $$;

INSERT INTO schema_migrations (version)
VALUES ('003_version_workspace_state')
ON CONFLICT (version) DO NOTHING;

COMMIT;
