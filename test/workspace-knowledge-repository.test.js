import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { readFile } from "node:fs/promises";
import { createWorkspaceKnowledgeRepository } from "../workspace-knowledge-repository.js";

const { Client, Pool } = pg;
const connectionString = process.env.TEST_DATABASE_URL;

test("workspace knowledge repository isolates document reads, writes and deletes in PostgreSQL", {
  skip: !connectionString && "TEST_DATABASE_URL is not configured",
}, async () => {
  const schema = "knowledge_it_" + randomUUID().replaceAll("-", "");
  const admin = new Client({ connectionString });
  await admin.connect();
  await admin.query(`CREATE SCHEMA "${schema}"`);
  await admin.end();

  const pool = new Pool({ connectionString, options: `-c search_path=${schema}` });
  try {
    await pool.query(await readFile(new URL("../migrations/001_identity_foundation.sql", import.meta.url), "utf8"));
    const workspaceA = randomUUID();
    const workspaceB = randomUUID();
    await pool.query(
      "INSERT INTO workspaces (id, name) VALUES ($1, 'A'), ($2, 'B')",
      [workspaceA, workspaceB],
    );
    const repository = createWorkspaceKnowledgeRepository(pool);
    const doc = { id: "shared-looking-id", metadata: { name: "A private file" }, chunks: [{ index: 0, text: "secret A" }] };
    await repository.put(workspaceA, doc);
    await assert.rejects(
      repository.put(workspaceB, { ...doc, metadata: { name: "B takeover attempt" }, chunks: [{ index: 0, text: "secret B" }] }),
      error => error.code === "KNOWLEDGE_DOCUMENT_NOT_FOUND",
    );
    assert.equal(await repository.get(workspaceB, doc.id), null);

    const docB = { id: "workspace-b-document", metadata: { name: "B private file" }, chunks: [{ index: 0, text: "secret B" }] };
    await repository.put(workspaceB, docB);
    assert.equal((await repository.list(workspaceA)).length, 1);
    assert.equal((await repository.list(workspaceB)).length, 1);
    assert.equal((await repository.get(workspaceA, doc.id)).metadata.name, "A private file");
    assert.equal((await repository.get(workspaceA, docB.id)), null);
    assert.equal((await repository.get(workspaceB, docB.id)).metadata.name, "B private file");

    assert.equal(await repository.delete(workspaceA, doc.id), true);
    assert.equal(await repository.get(workspaceA, doc.id), null);
    assert.equal((await repository.get(workspaceB, docB.id)).metadata.name, "B private file");
    assert.equal(await repository.delete(workspaceA, doc.id), false);

    await assert.rejects(repository.put(randomUUID(), { ...doc, id: "missing-workspace" }), error => error.code === "WORKSPACE_NOT_FOUND");
    await assert.rejects(repository.list("not-a-uuid"), error => error.code === "INVALID_WORKSPACE_ID");
    await assert.rejects(repository.put(workspaceA, { ...doc, chunks: {} }), TypeError);
  } finally {
    await pool.end();
    const cleanup = new Client({ connectionString });
    await cleanup.connect();
    await cleanup.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await cleanup.end();
  }
});

test("workspace knowledge repository binds every document query to workspace ownership", async () => {
  const calls = [];
  const pool = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (/SELECT id, metadata, chunks, created_at FROM knowledge_documents WHERE id/.test(sql)) {
        return { rowCount: 0, rows: [] };
      }
      if (/DELETE FROM knowledge_documents/.test(sql)) return { rowCount: 0, rows: [] };
      return { rowCount: 0, rows: [] };
    },
  };
  const repository = createWorkspaceKnowledgeRepository(pool);
  const workspaceId = "11111111-1111-4111-8111-111111111111";
  assert.equal(await repository.get(workspaceId, "doc-1"), null);
  assert.equal(await repository.delete(workspaceId, "doc-1"), false);
  assert.match(calls[0].sql, /id = \$1 AND workspace_id = \$2/);
  assert.match(calls[1].sql, /id = \$1 AND workspace_id = \$2/);
  assert.deepEqual(calls.map(call => call.params), [["doc-1", workspaceId], ["doc-1", workspaceId]]);
});
