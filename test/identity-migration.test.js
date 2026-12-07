import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(new URL("../migrations/001_identity_foundation.sql", import.meta.url), "utf8");

test("identity foundation migration is transactional and repeatable", () => {
  assert.doesNotMatch(migration, /\\\\n/);\n  assert.match(migration, /BEGIN;/);
  assert.match(migration.trim(), /COMMIT;$/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS schema_migrations/i);
  assert.match(migration, /ON CONFLICT \(version\) DO NOTHING/i);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS workspace_id/i);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS knowledge_documents/i);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS workspace_state/i);
  assert.match(migration, /jsonb_typeof\(payload\) = 'object'/i);
});

test("identity foundation defines the required account and workspace records", () => {
  for (const table of ["users", "workspaces", "workspace_state", "workspace_memberships", "sessions", "workspace_invites", "audit_events"]) {
    assert.match(migration, new RegExp("CREATE TABLE IF NOT EXISTS " + table + "\\s*\\(", "i"), table);
  }
  assert.match(migration, /UNIQUE INDEX IF NOT EXISTS users_email_lower_unique ON users \(lower\(email\)\)/i);
  assert.match(migration, /token_hash char\(64\) NOT NULL UNIQUE/i);
  assert.match(migration, /FOREIGN KEY \(active_workspace_id, user_id\) REFERENCES workspace_memberships\(workspace_id, user_id\) ON DELETE CASCADE/i);
  assert.match(migration, /role IN \('owner', 'admin', 'member', 'viewer'\)/i);
});

test("identity foundation does not switch authentication or rewrite existing application data", () => {
  assert.doesNotMatch(migration, /DROP TABLE|DROP COLUMN|TRUNCATE|DELETE FROM|UPDATE app_state|INSERT INTO app_state/i);
  assert.match(migration, /ALTER TABLE knowledge_documents\s+ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES workspaces\(id\) ON DELETE RESTRICT/i);
});
