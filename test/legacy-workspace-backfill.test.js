import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(new URL("../migrations/002_legacy_workspace_backfill.sql", import.meta.url), "utf8");

test("legacy workspace backfill is transactional and ordered after identity foundation", () => {
  assert.match(migration, /BEGIN;/);
  assert.match(migration.trim(), /COMMIT;$/);
  assert.match(migration, /001_identity_foundation must be applied before 002_legacy_workspace_backfill/);
  assert.match(migration, /INSERT INTO schema_migrations \(version\)[\s\S]*002_legacy_workspace_backfill[\s\S]*ON CONFLICT \(version\) DO NOTHING/i);
});

test("legacy workspace backfill copies existing state and preserves the source row", () => {
  assert.match(migration, /INSERT INTO workspace_state \(workspace_id, payload\)[\s\S]*SELECT[\s\S]*FROM app_state[\s\S]*WHERE id = 1[\s\S]*ON CONFLICT \(workspace_id\) DO NOTHING/i);
  assert.doesNotMatch(migration, /DELETE FROM app_state|UPDATE app_state|DROP TABLE app_state|TRUNCATE/i);
  assert.match(migration, /VALUES \('00000000-0000-4000-8000-000000000001', 'Default workspace', 'active'\)/i);
});

test("legacy knowledge documents are assigned without changing document content", () => {
  assert.match(migration, /UPDATE knowledge_documents\s+SET workspace_id = '00000000-0000-4000-8000-000000000001'\s+WHERE workspace_id IS NULL/i);
  assert.doesNotMatch(migration, /SET (metadata|chunks)\s*=/i);
});
