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
    runIdentityMigrations(null, { enabled: true, backupVerified: true }),
    /require a PostgreSQL pool/,
  );
});

test("enabled identity migrations require explicit backup-and-restore confirmation", async () => {
  let connections = 0;
  await assert.rejects(
    runIdentityMigrations({
      async connect() { connections++; throw new Error("must not connect"); },
    }, { enabled: true }),
    /explicit confirmation that backup and restore were verified/,
  );
  assert.equal(connections, 0);
});

test("identity migration versions are applied in dependency order", () => {
  assert.deepEqual(IDENTITY_MIGRATION_VERSIONS, [
    "001_identity_foundation",
    "002_legacy_workspace_backfill",
    "003_version_workspace_state",
  ]);
});

test("failed migration rolls back before releasing the advisory lock and pooled connection", async () => {
  const calls = [];
  let released = false;
  const pool = {
    async connect() {
      return {
        async query(sql) {
          calls.push(sql);
          if (sql.includes("to_regclass('schema_migrations')")) return { rows: [{ ledger: null }], rowCount: 1 };
          if (sql.includes("CREATE TABLE IF NOT EXISTS schema_migrations")) throw new Error("simulated migration failure");
          return { rows: [], rowCount: 0 };
        },
        release() { released = true; },
      };
    },
  };
  await assert.rejects(
    runIdentityMigrations(pool, { enabled: true, backupVerified: true }),
    /simulated migration failure/,
  );
  assert.ok(calls.some(sql => sql === "ROLLBACK"));
  assert.ok(calls.some(sql => sql.includes("pg_advisory_unlock")));
  assert.equal(released, true);
});
