import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";

const databaseUrl = process.env.TEST_DATABASE_URL;
const integration = Boolean(databaseUrl);

test("PostgreSQL transaction helper preserves concurrent updates across independent connections", { skip: !integration }, async () => {
  assert.ok(databaseUrl, "TEST_DATABASE_URL must be explicitly configured");
  const testUrl = new URL(databaseUrl);
  assert.match(decodeURIComponent(testUrl.pathname.slice(1)), /(?:^|_)test(?:$|_)/i,
    "TEST_DATABASE_URL must point to a database whose name clearly identifies it as a test database");
  if (process.env.DATABASE_URL) {
    assert.notEqual(new URL(process.env.DATABASE_URL).toString(), testUrl.toString(),
      "integration tests must never use DATABASE_URL");
  }

  const adminPool = new Pool({ connectionString: databaseUrl, max: 2 });
  const schema = "studio_it_" + randomUUID().replaceAll("-", "");
  await adminPool.query(`CREATE SCHEMA "${schema}"`);
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 4,
    options: `-c search_path=${schema}`
  });

  try {
    await pool.query("CREATE TABLE app_state (id integer PRIMARY KEY CHECK (id = 1), payload jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())");
    await pool.query("CREATE TABLE knowledge_documents (id text PRIMARY KEY, metadata jsonb NOT NULL, chunks jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now())");
    await pool.query("INSERT INTO app_state (id, payload) VALUES (1, $1::jsonb)", [JSON.stringify({ agents: [], workflows: [], runs: [] })]);

    const source = await readFile(new URL("../server.js", import.meta.url), "utf8");
    const loaderStart = source.indexOf("async function loadLockedDB(client) {");
    const loaderEnd = source.indexOf("\nasync function saveDB", loaderStart);
    const transactionStart = source.indexOf("async function commitStateTransaction(build) {");
    const transactionEnd = source.indexOf("\nfunction json(", transactionStart);
    assert.ok(loaderStart >= 0 && loaderEnd > loaderStart, "loadLockedDB source must exist");
    assert.ok(transactionStart >= 0 && transactionEnd > transactionStart, "commitStateTransaction source must exist");

    const loadLockedDB = new Function("return (" + source.slice(loaderStart, loaderEnd).trim().replace(/^async function loadLockedDB/, "async function") + ")")();
    const commitStateTransaction = new Function("pgPool", "loadLockedDB", "db", "return (" +
      source.slice(transactionStart, transactionEnd).trim().replace(/^async function commitStateTransaction/, "async function") +
      ")")(pool, loadLockedDB, { agents: [], workflows: [], runs: [] });

    const appendRun = label => commitStateTransaction(current => ({
      nextDB: { ...current, runs: [...current.runs, label] },
      result: label
    }));
    const results = await Promise.all([
      appendRun("parallel-a"),
      appendRun("parallel-b"),
      appendRun("parallel-c")
    ]);
    assert.deepEqual(new Set(results), new Set(["parallel-a", "parallel-b", "parallel-c"]));
    const saved = await pool.query("SELECT payload FROM app_state WHERE id = 1");
    assert.deepEqual(new Set(saved.rows[0].payload.runs), new Set(["parallel-a", "parallel-b", "parallel-c"]),
      "each transaction must build from the latest committed state without losing another request's update");

    await assert.rejects(commitStateTransaction(() => {
      throw new Error("intentional integration rollback");
    }), /intentional integration rollback/);
    const afterRollback = await pool.query("SELECT payload FROM app_state WHERE id = 1");
    assert.deepEqual(new Set(afterRollback.rows[0].payload.runs), new Set(["parallel-a", "parallel-b", "parallel-c"]),
      "a failed builder must not modify committed state");
    assert.equal(pool.totalCount - pool.idleCount, 0, "all transaction connections must be released");
  } finally {
    await pool.end();
    await adminPool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await adminPool.end();
  }
});
