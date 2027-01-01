import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { readFile } from "node:fs/promises";

const { Client, Pool } = pg;
const connectionString = process.env.TEST_DATABASE_URL;

test("identity migrations preserve and backfill legacy state and knowledge documents", {
  skip: !connectionString && "TEST_DATABASE_URL is not configured",
}, async () => {
  const schema = "identity_migration_it_" + randomUUID().replaceAll("-", "");
  const admin = new Client({ connectionString });
  await admin.connect();
  await admin.query(`CREATE SCHEMA "${schema}"`);
  await admin.end();

  const pool = new Pool({ connectionString, options: `-c search_path=${schema}` });
  try {
    const migration = async name => {
      const sql = await readFile(new URL("../migrations/" + name, import.meta.url), "utf8");
      await pool.query(sql);
    };

    await migration("001_identity_foundation.sql");
    await pool.query(`
      CREATE TABLE app_state (
        id integer PRIMARY KEY CHECK (id = 1),
        payload jsonb NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    const legacyPayload = {
      agents: [{ id: "agent-legacy", name: "Preserve me" }],
      workflows: [{ id: "workflow-legacy", name: "Legacy workflow" }],
      runs: [],
    };
    await pool.query(
      "INSERT INTO app_state (id, payload) VALUES (1, $1::jsonb)",
      [JSON.stringify(legacyPayload)],
    );
    await pool.query(
      "INSERT INTO knowledge_documents (id, metadata, chunks) VALUES ($1, $2::jsonb, $3::jsonb)",
      ["legacy-doc-1", JSON.stringify({ name: "Legacy guide" }), JSON.stringify([{ text: "Keep this chunk" }])],
    );

    await migration("002_legacy_workspace_backfill.sql");
    await migration("003_version_workspace_state.sql");

    const workspaceId = "00000000-0000-4000-8000-000000000001";
    const copiedState = await pool.query(
      "SELECT payload, version FROM workspace_state WHERE workspace_id = $1",
      [workspaceId],
    );
    assert.equal(copiedState.rowCount, 1);
    assert.deepEqual(copiedState.rows[0].payload, legacyPayload);
    assert.equal(Number(copiedState.rows[0].version), 1);

    const originalState = await pool.query("SELECT payload FROM app_state WHERE id = 1");
    assert.deepEqual(originalState.rows[0].payload, legacyPayload);

    const copiedDocument = await pool.query(
      "SELECT metadata, chunks, workspace_id FROM knowledge_documents WHERE id = $1",
      ["legacy-doc-1"],
    );
    assert.equal(copiedDocument.rowCount, 1);
    assert.deepEqual(copiedDocument.rows[0].metadata, { name: "Legacy guide" });
    assert.deepEqual(copiedDocument.rows[0].chunks, [{ text: "Keep this chunk" }]);
    assert.equal(copiedDocument.rows[0].workspace_id, workspaceId);

    // Re-running the backfill and version migration must not overwrite state.
    await pool.query(
      "UPDATE workspace_state SET payload = $2::jsonb WHERE workspace_id = $1",
      [workspaceId, JSON.stringify({ agents: [{ id: "edited-after-copy" }] })],
    );
    await migration("002_legacy_workspace_backfill.sql");
    await migration("003_version_workspace_state.sql");
    const afterRetry = await pool.query(
      "SELECT payload, version FROM workspace_state WHERE workspace_id = $1",
      [workspaceId],
    );
    assert.deepEqual(afterRetry.rows[0].payload, { agents: [{ id: "edited-after-copy" }] });
    assert.equal(Number(afterRetry.rows[0].version), 1);

    const ledger = await pool.query("SELECT version FROM schema_migrations ORDER BY version");
    assert.deepEqual(ledger.rows.map(row => row.version), [
      "001_identity_foundation",
      "002_legacy_workspace_backfill",
      "003_version_workspace_state",
    ]);
  } finally {
    await pool.end();
    const cleanup = new Client({ connectionString });
    await cleanup.connect();
    await cleanup.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await cleanup.end();
  }
});
