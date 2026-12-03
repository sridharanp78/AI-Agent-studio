import test from "node:test";
import assert from "node:assert/strict";
import {
  initializeCredentialVault,
  createAgentCredential,
  listAgentCredentials,
  getAgentCredentialSecret,
  deleteAgentCredential,
  deleteAgentCredentials
} from "../credential-vault-store.js";

const key = Buffer.alloc(32, 11);
function fakePool() {
  const rows = new Map();
  const calls = [];
  return {
    rows, calls,
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql.startsWith("CREATE ") || sql.startsWith("CREATE INDEX")) return { rowCount: 0, rows: [] };
      if (sql.startsWith("INSERT INTO agent_credentials")) {
        const [id, agent_id, name, provider, encrypted_secret] = values;
        const row = { id, agent_id, name, provider, encrypted_secret: JSON.parse(encrypted_secret), created_at: "now", updated_at: "now" };
        rows.set(id, row);
        return { rowCount: 1, rows: [row] };
      }
      if (sql.startsWith("SELECT id, agent_id")) {
        return { rowCount: [...rows.values()].filter(r => r.agent_id === values[0]).length, rows: [...rows.values()].filter(r => r.agent_id === values[0]).map(({encrypted_secret,...r}) => r) };
      }
      if (sql.startsWith("SELECT id, encrypted_secret")) {
        const row = rows.get(values[0]);
        return { rowCount: row && row.agent_id === values[1] ? 1 : 0, rows: row && row.agent_id === values[1] ? [{ id: row.id, encrypted_secret: row.encrypted_secret }] : [] };
      }
      if (sql.startsWith("DELETE FROM agent_credentials WHERE agent_id = $1")) {
        const matches = [...rows.values()].filter(row => row.agent_id === values[0]);
        for (const row of matches) rows.delete(row.id);
        return { rowCount: matches.length, rows: matches.map(row => ({ id: row.id })) };
      }
      if (sql.startsWith("DELETE FROM agent_credentials")) {
        const row = rows.get(values[0]);
        if (row && row.agent_id === values[1]) { rows.delete(values[0]); return { rowCount: 1, rows: [{ id: values[0] }] }; }
        return { rowCount: 0, rows: [] };
      }
      throw new Error("Unexpected SQL in test: " + sql);
    }
  };
}

test("creates the PostgreSQL vault schema and scoped index", async () => {
  const pool = fakePool();
  await initializeCredentialVault(pool);
  assert.equal(pool.calls.length, 2);
  assert.match(pool.calls[0].sql, /encrypted_secret jsonb NOT NULL/);
  assert.match(pool.calls[1].sql, /agent_credentials_agent_id_idx/);
});

test("stores only encrypted secret data and lists metadata without secret material", async () => {
  const pool = fakePool();
  const created = await createAgentCredential({ pool, key, agentId: "agent-a", name: "OpenAI key", provider: "OpenAI", secret: "sensitive-value" });
  assert.equal(created.provider, "openai");
  assert.equal(Object.hasOwn(created, "secret"), false);
  assert.equal(Object.hasOwn(created, "encrypted_secret"), false);
  const stored = pool.rows.get(created.id);
  assert.notEqual(stored.encrypted_secret.ciphertext, Buffer.from("sensitive-value").toString("base64"));
  const listed = await listAgentCredentials({ pool, agentId: "agent-a" });
  assert.deepEqual(listed, [created]);
  assert.equal(JSON.stringify(listed).includes("sensitive-value"), false);
});

test("decrypts only within the owning agent scope", async () => {
  const pool = fakePool();
  const created = await createAgentCredential({ pool, key, agentId: "agent-a", name: "Token", provider: "custom", secret: "secret-value" });
  assert.equal(await getAgentCredentialSecret({ pool, key, agentId: "agent-a", credentialId: created.id }), "secret-value");
  assert.equal(await getAgentCredentialSecret({ pool, key, agentId: "agent-b", credentialId: created.id }), null);
});

test("deletes credentials only for the owning agent", async () => {
  const pool = fakePool();
  const created = await createAgentCredential({ pool, key, agentId: "agent-a", name: "Token", provider: "custom", secret: "secret-value" });
  assert.equal(await deleteAgentCredential({ pool, agentId: "agent-b", credentialId: created.id }), false);
  assert.equal(await deleteAgentCredential({ pool, agentId: "agent-a", credentialId: created.id }), true);
  assert.equal(await getAgentCredentialSecret({ pool, key, agentId: "agent-a", credentialId: created.id }), null);
});

test("validates metadata and never sends a query for invalid credentials", async () => {
  const pool = fakePool();
  await assert.rejects(createAgentCredential({ pool, key, agentId: "", name: "Token", provider: "custom", secret: "x" }), /Agent ID/);
  await assert.rejects(createAgentCredential({ pool, key, agentId: "agent-a", name: "Token", provider: "../bad", secret: "x" }), /unsupported characters/);
  await assert.rejects(createAgentCredential({ pool, key, agentId: "agent-a", name: "Token", provider: "custom", secret: "" }), /non-empty string/);
  assert.equal(pool.calls.length, 0);
});


test("deletes all credentials for one removed agent without affecting other agents", async () => {
  const pool = fakePool();
  const first = await createAgentCredential({ pool, key, agentId: "agent-a", name: "First", provider: "openai", secret: "first-secret" });
  const second = await createAgentCredential({ pool, key, agentId: "agent-a", name: "Second", provider: "google", secret: "second-secret" });
  const other = await createAgentCredential({ pool, key, agentId: "agent-b", name: "Other", provider: "anthropic", secret: "other-secret" });
  assert.equal(await deleteAgentCredentials({ pool, agentId: "agent-a" }), 2);
  assert.equal(await getAgentCredentialSecret({ pool, key, agentId: "agent-a", credentialId: first.id }), null);
  assert.equal(await getAgentCredentialSecret({ pool, key, agentId: "agent-a", credentialId: second.id }), null);
  assert.equal(await getAgentCredentialSecret({ pool, key, agentId: "agent-b", credentialId: other.id }), "other-secret");
  assert.equal(await deleteAgentCredentials({ pool, agentId: "agent-a" }), 0);
});
