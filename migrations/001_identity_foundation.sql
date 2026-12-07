-- 001_identity_foundation.sql
-- Additive identity/workspace foundation. This migration deliberately does not
-- change application authentication or move existing app_state data.
-- Run only after taking and verifying a PostgreSQL backup.

BEGIN;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  password_hash text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled', 'pending')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_email_nonempty CHECK (length(trim(email)) > 3),
  CONSTRAINT users_password_hash_nonempty CHECK (length(password_hash) > 20)
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_unique ON users (lower(email));

CREATE TABLE IF NOT EXISTS workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workspaces_name_nonempty CHECK (length(trim(name)) > 0)
);

-- The application currently stores agents, workflows, runs, and MCP settings
-- together in one global app_state JSON document. This table is the additive
-- destination for the later per-workspace state backfill and repository switch.
CREATE TABLE IF NOT EXISTS workspace_state (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workspace_state_payload_object CHECK (jsonb_typeof(payload) = 'object')
);

CREATE TABLE IF NOT EXISTS workspace_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'member', 'viewer')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'invited', 'suspended', 'removed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, user_id),
  UNIQUE (workspace_id, user_id, id)
);
CREATE INDEX IF NOT EXISTS workspace_memberships_user_active_idx
  ON workspace_memberships (user_id, workspace_id) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash char(64) NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  active_workspace_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  CONSTRAINT sessions_workspace_membership_fk FOREIGN KEY (active_workspace_id, user_id) REFERENCES workspace_memberships(workspace_id, user_id) ON DELETE CASCADE,\n  CONSTRAINT sessions_token_hash_hex CHECK (token_hash ~ '^[a-f0-9]{64}
  CONSTRAINT sessions_expiry_after_creation CHECK (expires_at > created_at),
  CONSTRAINT sessions_revocation_after_creation CHECK (revoked_at IS NULL OR revoked_at >= created_at)
);
CREATE INDEX IF NOT EXISTS sessions_user_active_idx
  ON sessions (user_id, expires_at) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions (expires_at);

CREATE TABLE IF NOT EXISTS workspace_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  invited_email text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin', 'member', 'viewer')),
  token_hash char(64) NOT NULL UNIQUE,
  invited_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  revoked_at timestamptz,
  CONSTRAINT workspace_invites_email_nonempty CHECK (length(trim(invited_email)) > 3),
  CONSTRAINT workspace_invites_token_hash_hex CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  CONSTRAINT workspace_invites_expiry_after_creation CHECK (expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS workspace_invites_pending_idx
  ON workspace_invites (workspace_id, lower(invited_email), expires_at)
  WHERE accepted_at IS NULL AND revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS audit_events (
  id bigserial PRIMARY KEY,
  workspace_id uuid REFERENCES workspaces(id) ON DELETE SET NULL,
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action text NOT NULL,
  resource_type text NOT NULL,
  resource_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT audit_action_nonempty CHECK (length(trim(action)) > 0),
  CONSTRAINT audit_resource_type_nonempty CHECK (length(trim(resource_type)) > 0)
);
CREATE INDEX IF NOT EXISTS audit_events_workspace_created_idx
  ON audit_events (workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS audit_events_actor_created_idx
  ON audit_events (actor_user_id, created_at DESC);

-- Match the table currently created by server.js so this migration also works
-- on a fresh PostgreSQL database before the application has booted once.
CREATE TABLE IF NOT EXISTS knowledge_documents (
  id text PRIMARY KEY,
  metadata jsonb NOT NULL,
  chunks jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Knowledge documents are currently global. Keep ownership nullable until the
-- explicit backfill is performed and verified in a later migration.
ALTER TABLE knowledge_documents
  ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES workspaces(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS knowledge_documents_workspace_idx
  ON knowledge_documents (workspace_id, created_at DESC);

INSERT INTO schema_migrations (version)
VALUES ('001_identity_foundation')
ON CONFLICT (version) DO NOTHING;

COMMIT;
),
  CONSTRAINT sessions_expiry_after_creation CHECK (expires_at > created_at),
  CONSTRAINT sessions_revocation_after_creation CHECK (revoked_at IS NULL OR revoked_at >= created_at)
);
CREATE INDEX IF NOT EXISTS sessions_user_active_idx
  ON sessions (user_id, expires_at) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions (expires_at);

CREATE TABLE IF NOT EXISTS workspace_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  invited_email text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin', 'member', 'viewer')),
  token_hash char(64) NOT NULL UNIQUE,
  invited_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  revoked_at timestamptz,
  CONSTRAINT workspace_invites_email_nonempty CHECK (length(trim(invited_email)) > 3),
  CONSTRAINT workspace_invites_token_hash_hex CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  CONSTRAINT workspace_invites_expiry_after_creation CHECK (expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS workspace_invites_pending_idx
  ON workspace_invites (workspace_id, lower(invited_email), expires_at)
  WHERE accepted_at IS NULL AND revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS audit_events (
  id bigserial PRIMARY KEY,
  workspace_id uuid REFERENCES workspaces(id) ON DELETE SET NULL,
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action text NOT NULL,
  resource_type text NOT NULL,
  resource_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT audit_action_nonempty CHECK (length(trim(action)) > 0),
  CONSTRAINT audit_resource_type_nonempty CHECK (length(trim(resource_type)) > 0)
);
CREATE INDEX IF NOT EXISTS audit_events_workspace_created_idx
  ON audit_events (workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS audit_events_actor_created_idx
  ON audit_events (actor_user_id, created_at DESC);

-- Match the table currently created by server.js so this migration also works
-- on a fresh PostgreSQL database before the application has booted once.
CREATE TABLE IF NOT EXISTS knowledge_documents (
  id text PRIMARY KEY,
  metadata jsonb NOT NULL,
  chunks jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Knowledge documents are currently global. Keep ownership nullable until the
-- explicit backfill is performed and verified in a later migration.
ALTER TABLE knowledge_documents
  ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES workspaces(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS knowledge_documents_workspace_idx
  ON knowledge_documents (workspace_id, created_at DESC);

INSERT INTO schema_migrations (version)
VALUES ('001_identity_foundation')
ON CONFLICT (version) DO NOTHING;

COMMIT;
