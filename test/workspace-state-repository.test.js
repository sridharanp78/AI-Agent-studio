import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { readFile } from "node:fs/promises";
import { createWorkspaceStateRepository } from "../workspace-state-repository.js";

const { Client, Pool } = pg;
const connectionString = process.env.TEST_DATABASE_URL;

test("workspace state repository isolates reads and uses optimistic concurrency in PostgreSQL", {
  skip: !connectionString && "TEST_DATABASE_URL is not configured",
}, async () => {
  const schema = "workspace_state_it_" + randomUUID().replaceAll("-", "");
  const admin = new Client({ connectionString });
  await admin.connect();
  await admin.query(`CREATE SCHEMA "${schema}"`);
  await admin.end();

  const pool = new Pool({ connectionString, options: `-c search_path=${schema}` });
  try {
    for (const migration of [
      "../migrations/001_identity_foundation.sql",
      "../migrations/002_legacy_workspace_backfill.sql",
      "../migrations/003_version_workspace_state.sql",
    ]) {
      await pool.query(await readFile(new URL(migration, import.meta.url), "utf8"));
    }

    const workspaceA = randomUUID();
    const workspaceB = randomUUID();
    await pool.query(
      "INSERT INTO workspaces (id, name) VALUES ($1, 'Workspace A'), ($2, 'Workspace B')",
      [workspaceA, workspaceB],
    );

    const repository = createWorkspaceStateRepository(pool);
    assert.deepEqual(await repository.get(workspaceA), {});
    assert.deepEqual(await repository.get(workspaceB), {});

    const firstA = await repository.saveVersioned(workspaceA, { agents: [{ id: "a-private" }] }, 0);
    const firstB = await repository.saveVersioned(workspaceB, { agents: [{ id: "b-private" }] }, 0);
    assert.equal(firstA.version, 1);
    assert.equal(firstB.version, 1);
    assert.deepEqual(await repository.get(workspaceA), { agents: [{ id: "a-private" }] });
    assert.deepEqual(await repository.get(workspaceB), { agents: [{ id: "b-private" }] });

    const concurrent = await Promise.allSettled([
      repository.saveVersioned(workspaceA, { agents: [{ id: "a-update-one" }] }, firstA.version),
      repository.saveVersioned(workspaceA, { agents: [{ id: "a-update-two" }] }, firstA.version),
    ]);
    assert.equal(concurrent.filter(result => result.status === "fulfilled").length, 1);
    const rejected = concurrent.find(result => result.status === "rejected");
    assert.equal(rejected.reason.code, "WORKSPACE_STATE_CONFLICT");
    assert.equal((await repository.getVersioned(workspaceA)).version, 2);
    assert.deepEqual(await repository.get(workspaceB), { agents: [{ id: "b-private" }] });

    await repository.save(workspaceB, { workflows: [{ id: "b-flow" }] });
    assert.deepEqual(await repository.get(workspaceB), { workflows: [{ id: "b-flow" }] });
    assert.deepEqual(await repository.get(workspaceA), (await repository.getVersioned(workspaceA)).payload);

    await pool.query("UPDATE workspaces SET status = 'suspended' WHERE id = $1", [workspaceB]);
    await assert.rejects(repository.get(workspaceB), error => error.code === "WORKSPACE_NOT_FOUND");
    await assert.rejects(repository.save(workspaceB, { workflows: [] }), error => error.code === "WORKSPACE_NOT_FOUND");
    await assert.rejects(repository.saveVersioned(workspaceA, [], 2), error => error.code === "INVALID_WORKSPACE_STATE");
    await assert.rejects(repository.saveVersioned(workspaceA, {}, -1), error => error.code === "INVALID_WORKSPACE_STATE_VERSION");
    await assert.rejects(repository.get("not-a-uuid"), error => error.code === "INVALID_WORKSPACE_ID");
  } finally {
    await pool.end();
    const cleanup = new Client({ connectionString });
    await cleanup.connect();
    await cleanup.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await cleanup.end();
  }
});

test("workspace state repository binds all reads and writes to the supplied workspace", async () => {
  const calls = [];
  const pool = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (/SELECT COALESCE\(state\.payload/.test(sql)) {
        return { rowCount: 1, rows: [{ payload: {}, version: "1" }] };
      }
      if (/UPDATE workspace_state AS state/.test(sql)) {
        return { rowCount: 1, rows: [{ payload: JSON.parse(params[1]), version: "2" }] };
      }
      return { rowCount: 1, rows: [{ id: params[0] }] };
    },
  };
  const repository = createWorkspaceStateRepository(pool);
  const workspaceId = "11111111-1111-4111-8111-111111111111";
  await repository.get(workspaceId);
  await repository.saveVersioned(workspaceId, { agents: [] }, 1);
  assert.match(calls[0].sql, /workspace\.id = \$1 AND workspace\.status = 'active'/);
  assert.match(calls[1].sql, /state\.workspace_id = \$1/);
  assert.match(calls[1].sql, /state\.version = \$3/);
  assert.deepEqual(calls.map(call => call.params[0]), [workspaceId, workspaceId]);
});
