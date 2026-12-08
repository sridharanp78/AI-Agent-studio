import test from "node:test";
import assert from "node:assert/strict";
import {
  runIdentityMigrations,
  IDENTITY_MIGRATION_VERSIONS,
} from "../identity-migration-runner.js";

test("identity migration runner is inert unless explicitly enabled", async () => {
  let connections = 0;
  const result = await runIdentityMigrations({
    async connect() { connections++; throw new Error("must not connect"); },
  });
  assert.deepEqual(result, { applied: [], skipped: [] });
  assert.equal(connections, 0);
});

test("enabled identity migrations require a PostgreSQL pool", async () => {
  await assert.rejects(
    runIdentityMigrations(null, { enabled: true }),
    /require a PostgreSQL pool/,
  );
});

test("identity migration versions are applied in dependency order", () => {
  assert.deepEqual(IDENTITY_MIGRATION_VERSIONS, [
    "001_identity_foundation",
    "002_legacy_workspace_backfill",
    "003_version_workspace_state",
  ]);
});
