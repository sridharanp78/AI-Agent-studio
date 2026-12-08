import test from "node:test";
import assert from "node:assert/strict";
import { runIdentityMigrations, IDENTITY_MIGRATION_VERSIONS } from "../identity-migration-runner.js";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { createWorkspaceStateRepository } from "../workspace-state-repository.js";

const { Client } = pg;
const connectionString = process.env.TEST_DATABASE_URL;

test("PostgreSQL identity and legacy workspace migrations execute and preserve legacy data", {
  skip: !connectionString && "TEST_DATABASE_URL is not configured",
}, async () => {
  const client = new Client({ connectionString });
  const schema = "migration_it_" + randomUUID().replaceAll("-", "");
  await client.connect();
  try {
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET search_path TO "${schema}"`);

    // Seed the legacy tables before the runner, matching a live single-tenant
    // installation. Migration 001 adds the workspace column; migration 002
    // copies the state and assigns the existing knowledge records.
    await client.query("CREATE TABLE app_state (id integer PRIMARY KEY CHECK (id = 1), payload jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())");
    await client.query("CREATE TABLE knowledge_documents (id text PRIMARY KEY, metadata jsonb NOT NULL, chunks jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now())");
    await client.query(
      "INSERT INTO app_state (id, payload) VALUES (1, $1::jsonb)",
      [JSON.stringify({ agents: [{ id: "agent-a", name: "Legacy Agent" }], workflows: [{ id: "flow-a" }], runs: [] })],
    );
    await client.query(
      "INSERT INTO knowledge_documents (id, metadata, chunks) VALUES ($1, $2::jsonb, $3::jsonb)",
      ["doc-a", JSON.stringify({ name: "Legacy document" }), JSON.stringify([{ text: "keep this chunk" }])],
    );

    const migrationPool = {
      async connect() {
        return { query: client.query.bind(client), release() {} };
      },
    };
    const migrationResult = await runIdentityMigrations(migrationPool, { enabled: true, backupVerified: true });
    assert.deepEqual(migrationResult.applied, [...IDENTITY_MIGRATION_VERSIONS]);
    assert.deepEqual(migrationResult.skipped, []);

    const workspace = await client.query(
      "SELECT id, name FROM workspaces WHERE id = $1",
      ["00000000-0000-4000-8000-000000000001"],
    );
    assert.equal(workspace.rowCount, 1);
    assert.equal(workspace.rows[0].name, "Default workspace");

    const state = await client.query(
      "SELECT payload FROM workspace_state WHERE workspace_id = $1",
      ["00000000-0000-4000-8000-000000000001"],
    );
    assert.deepEqual(state.rows[0].payload.agents, [{ id: "agent-a", name: "Legacy Agent" }]);
    assert.deepEqual(state.rows[0].payload.workflows, [{ id: "flow-a" }]);

    const original = await client.query("SELECT payload FROM app_state WHERE id = 1");
    assert.deepEqual(original.rows[0].payload.agents, [{ id: "agent-a", name: "Legacy Agent" }]);

    const document = await client.query(
      "SELECT workspace_id, metadata, chunks FROM knowledge_documents WHERE id = $1",
      ["doc-a"],
    );
    assert.equal(document.rows[0].workspace_id, "00000000-0000-4000-8000-000000000001");
    assert.deepEqual(document.rows[0].metadata, { name: "Legacy document" });
    assert.deepEqual(document.rows[0].chunks, [{ text: "keep this chunk" }]);

    const repository = createWorkspaceStateRepository(client);
    const legacyWorkspaceId = "00000000-0000-4000-8000-000000000001";
    const secondWorkspaceId = "00000000-0000-4000-8000-000000000002";
    assert.deepEqual((await repository.get(legacyWorkspaceId)).agents, [{ id: "agent-a", name: "Legacy Agent" }]);
    const initialVersion = await repository.getVersioned(legacyWorkspaceId);
    assert.equal(initialVersion.version, 1);
    const versionedSave = await repository.saveVersioned(
      legacyWorkspaceId,
      { agents: [{ id: "agent-a", name: "Legacy Agent" }], marker: "versioned-save" },
      initialVersion.version,
    );
    assert.equal(versionedSave.version, 2);
    await assert.rejects(
      repository.saveVersioned(legacyWorkspaceId, { marker: "stale-write" }, initialVersion.version),
      error => error.code === "WORKSPACE_STATE_CONFLICT",
    );

    await client.query(
      "INSERT INTO workspaces (id, name, status) VALUES ($1, 'Second workspace', 'active')",
      [secondWorkspaceId],
    );
    const secondWorkspaceInitial = await repository.getVersioned(secondWorkspaceId);
    assert.equal(secondWorkspaceInitial.version, 0);
    const secondWorkspaceSaved = await repository.saveVersioned(
      secondWorkspaceId,
      { agents: [{ id: "agent-b" }], workflows: [] },
      secondWorkspaceInitial.version,
    );
    assert.equal(secondWorkspaceSaved.version, 1);
    assert.deepEqual(await repository.get(secondWorkspaceId), { agents: [{ id: "agent-b" }], workflows: [] });
    assert.deepEqual((await repository.get(legacyWorkspaceId)).agents, [{ id: "agent-a", name: "Legacy Agent" }]);

    // Updating the legacy workspace must not be overwritten by a repeated
    // copy-only backfill, and must not mutate the original app_state row.
    await repository.save(legacyWorkspaceId, { agents: [{ id: "agent-a", name: "Legacy Agent" }], marker: "workspace-write" });
    await client.query("UPDATE workspaces SET status = 'suspended' WHERE id = $1", [secondWorkspaceId]);
    await assert.rejects(repository.get(secondWorkspaceId), error => error.code === "WORKSPACE_NOT_FOUND");
    await assert.rejects(repository.save(secondWorkspaceId, { agents: [] }), error => error.code === "WORKSPACE_NOT_FOUND");
    await assert.rejects(repository.get("not-a-uuid"), error => error.code === "INVALID_WORKSPACE_ID");
    await assert.rejects(repository.save(legacyWorkspaceId, []), error => error.code === "INVALID_WORKSPACE_STATE");

    // A repeated runner invocation skips the completed ledger entries.
    const repeatedMigrations = await runIdentityMigrations(migrationPool, { enabled: true, backupVerified: true });
    assert.deepEqual(repeatedMigrations.applied, []);
    assert.deepEqual(repeatedMigrations.skipped, [...IDENTITY_MIGRATION_VERSIONS]);
    const counts = await client.query(
      "SELECT (SELECT count(*)::int FROM workspaces) AS workspaces, (SELECT count(*)::int FROM workspace_state) AS states, (SELECT count(*)::int FROM knowledge_documents) AS documents",
    );
    assert.deepEqual(counts.rows[0], { workspaces: 2, states: 2, documents: 1 });
    const preserved = await repository.get(legacyWorkspaceId);
    assert.equal(preserved.marker, "workspace-write");
    assert.equal((await repository.getVersioned(legacyWorkspaceId)).version, 3);
    const untouchedSource = await client.query("SELECT payload FROM app_state WHERE id = 1");
    assert.deepEqual(untouchedSource.rows[0].payload.agents, [{ id: "agent-a", name: "Legacy Agent" }]);
  } finally {
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => {});
    await client.end();
  }
});
