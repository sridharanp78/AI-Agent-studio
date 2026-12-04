import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";

const databaseUrl = process.env.TEST_DATABASE_URL;

test("PostgreSQL credential create, activation, and agent deletion races remain consistent", { skip: !databaseUrl }, async () => {
  const parsed = new URL(databaseUrl);
  assert.match(decodeURIComponent(parsed.pathname.slice(1)), /(?:^|_)test(?:$|_)/i,
    "TEST_DATABASE_URL must identify a test database");
  if (process.env.DATABASE_URL) {
    assert.notEqual(parsed.toString(), new URL(process.env.DATABASE_URL).toString(),
      "credential race tests must never use DATABASE_URL");
  }

  const admin = new Pool({ connectionString: databaseUrl, max: 2 });
  const schema = "studio_cred_it_" + randomUUID().replaceAll("-", "");
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const pool = new Pool({ connectionString: databaseUrl, max: 5, options: `-c search_path=${schema}` });

  const agent = { id: "agent-1", credentialId: null };
  const initial = { agents: [agent], workflows: [], runs: [] };
  const ready = () => {
    let resolve;
    const promise = new Promise(r => { resolve = r; });
    return { promise, resolve };
  };

  async function transaction(build) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query("SELECT payload FROM app_state WHERE id = 1 FOR UPDATE");
      const payload = result.rows[0].payload;
      const outcome = await build(client, payload);
      if (outcome?.rollback) {
        await client.query("ROLLBACK");
        return outcome.value;
      }
      if (outcome?.payload) {
        await client.query("UPDATE app_state SET payload = $1::jsonb WHERE id = 1", [JSON.stringify(outcome.payload)]);
      }
      await client.query("COMMIT");
      return outcome?.value;
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch {}
      throw error;
    } finally {
      client.release();
    }
  }

  async function deleteAgent() {
    return transaction(async (client, payload) => {
      if (!payload.agents.some(item => item.id === agent.id)) return { rollback: true, value: false };
      await client.query("DELETE FROM agent_credentials WHERE agent_id = $1", [agent.id]);
      return { payload: { ...payload, agents: payload.agents.filter(item => item.id !== agent.id) }, value: true };
    });
  }

  async function createCredential(id) {
    return transaction(async (client, payload) => {
      if (!payload.agents.some(item => item.id === agent.id)) return { rollback: true, value: false };
      await client.query("INSERT INTO agent_credentials (id, agent_id) VALUES ($1, $2)", [id, agent.id]);
      return { value: true };
    });
  }

  try {
    await pool.query("CREATE TABLE app_state (id integer PRIMARY KEY CHECK (id = 1), payload jsonb NOT NULL)");
    await pool.query("CREATE TABLE agent_credentials (id text PRIMARY KEY, agent_id text NOT NULL)");
    await pool.query("INSERT INTO app_state (id, payload) VALUES (1, $1::jsonb)", [JSON.stringify(initial)]);

    // Credential creation wins the lock first; deletion must then remove the newly committed row.
    const createLocked = ready(), releaseCreate = ready();
    const creating = transaction(async (client, payload) => {
      assert.ok(payload.agents.some(item => item.id === agent.id));
      createLocked.resolve();
      await releaseCreate.promise;
      await client.query("INSERT INTO agent_credentials (id, agent_id) VALUES ('created-first', $1)", [agent.id]);
      return { value: true };
    });
    await createLocked.promise;
    const deletingAfterCreate = deleteAgent();
    releaseCreate.resolve();
    assert.equal(await creating, true);
    assert.equal(await deletingAfterCreate, true);
    let state = await pool.query("SELECT payload FROM app_state WHERE id = 1");
    let credentials = await pool.query("SELECT id FROM agent_credentials");
    assert.equal(state.rows[0].payload.agents.length, 0);
    assert.equal(credentials.rowCount, 0, "deletion must remove a credential created immediately before it");

    // Deletion wins the lock first; a waiting create must re-read state and reject the missing agent.
    await pool.query("UPDATE app_state SET payload = $1::jsonb WHERE id = 1", [JSON.stringify(initial)]);
    const deleteLocked = ready(), releaseDelete = ready();
    const deleting = transaction(async (client, payload) => {
      assert.ok(payload.agents.some(item => item.id === agent.id));
      deleteLocked.resolve();
      await releaseDelete.promise;
      await client.query("DELETE FROM agent_credentials WHERE agent_id = $1", [agent.id]);
      return { payload: { ...payload, agents: [] }, value: true };
    });
    await deleteLocked.promise;
    const creatingAfterDelete = createCredential("created-after-delete");
    releaseDelete.resolve();
    assert.equal(await deleting, true);
    assert.equal(await creatingAfterDelete, false);
    state = await pool.query("SELECT payload FROM app_state WHERE id = 1");
    credentials = await pool.query("SELECT id FROM agent_credentials");
    assert.equal(state.rows[0].payload.agents.length, 0);
    assert.equal(credentials.rowCount, 0, "a waiting create must not leave an orphan credential");

    // Activation and credential deletion serialize; deletion clears the active reference.
    await pool.query("UPDATE app_state SET payload = $1::jsonb WHERE id = 1", [
      JSON.stringify({ ...initial, agents: [{ ...agent, credentialId: null }] })
    ]);
    await pool.query("INSERT INTO agent_credentials (id, agent_id) VALUES ('active-race', $1)", [agent.id]);
    const activationLocked = ready(), releaseActivation = ready();
    const activating = transaction(async (client, payload) => {
      const exists = await client.query("SELECT id FROM agent_credentials WHERE id = 'active-race' AND agent_id = $1", [agent.id]);
      assert.equal(exists.rowCount, 1);
      activationLocked.resolve();
      await releaseActivation.promise;
      return { payload: { ...payload, agents: payload.agents.map(item => ({ ...item, credentialId: "active-race" })) } };
    });
    await activationLocked.promise;
    const deletingCredential = transaction(async (client, payload) => {
      await client.query("DELETE FROM agent_credentials WHERE id = 'active-race' AND agent_id = $1", [agent.id]);
      return { payload: { ...payload, agents: payload.agents.map(item => item.credentialId === "active-race" ? { ...item, credentialId: null } : item) } };
    });
    releaseActivation.resolve();
    await activating;
    await deletingCredential;
    state = await pool.query("SELECT payload FROM app_state WHERE id = 1");
    credentials = await pool.query("SELECT id FROM agent_credentials");
    assert.equal(state.rows[0].payload.agents[0].credentialId, null);
    assert.equal(credentials.rowCount, 0);
    assert.equal(pool.totalCount - pool.idleCount, 0, "all race-test connections must be released");
  } finally {
    await pool.end();
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.end();
  }
});
