import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import pg from "pg";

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

    const identity = await readFile(new URL("../migrations/001_identity_foundation.sql", import.meta.url), "utf8");
    const backfill = await readFile(new URL("../migrations/002_legacy_workspace_backfill.sql", import.meta.url), "utf8");

    await client.query(identity);
    await client.query("CREATE TABLE app_state (id integer PRIMARY KEY CHECK (id = 1), payload jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())");
    await client.query(
      "INSERT INTO app_state (id, payload) VALUES (1, $1::jsonb)",
      [JSON.stringify({ agents: [{ id: "agent-a", name: "Legacy Agent" }], workflows: [{ id: "flow-a" }], runs: [] })],
    );
    await client.query(
      "INSERT INTO knowledge_documents (id, metadata, chunks) VALUES ($1, $2::jsonb, $3::jsonb)",
      ["doc-a", JSON.stringify({ name: "Legacy document" }), JSON.stringify([{ text: "keep this chunk" }])],
    );

    await client.query(backfill);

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

    // Both migrations are intended to be safely repeatable.
    await client.query(identity);
    await client.query(backfill);
    const counts = await client.query(
      "SELECT (SELECT count(*)::int FROM workspaces) AS workspaces, (SELECT count(*)::int FROM workspace_state) AS states, (SELECT count(*)::int FROM knowledge_documents) AS documents",
    );
    assert.deepEqual(counts.rows[0], { workspaces: 1, states: 1, documents: 1 });
  } finally {
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => {});
    await client.end();
  }
});
