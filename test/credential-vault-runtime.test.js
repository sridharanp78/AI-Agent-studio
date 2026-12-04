import test from "node:test";
import assert from "node:assert/strict";
import { resolveAgentCredentialSecret } from "../credential-vault-runtime.js";

const credential = { id: "cred-1", provider: "openai", name: "Production key" };
function dependencies(overrides = {}) {
  const calls = [];
  const activeCredentialId = overrides.activeCredentialId === undefined ? "cred-1" : overrides.activeCredentialId;
  const client = {
    query: async sql => {
      calls.push(["query", sql]);
      if (sql.startsWith("SELECT payload")) {
        return { rowCount: 1, rows: [{ payload: { agents: [{ id: "agent-1", credentialId: activeCredentialId }] } }] };
      }
      return { rowCount: 1, rows: [] };
    },
    release: () => calls.push(["release"])
  };
  return {
    calls,
    pool: { connect: async () => { calls.push(["connect"]); return client; } },
    listCredentials: async args => { calls.push(["list", args]); return [credential]; },
    getSecret: async args => { calls.push(["get", args]); return "secret-value"; },
    ...overrides
  };
}
const base = {
  key: Buffer.alloc(32),
  agentId: "agent-1",
  credentialId: "cred-1",
  provider: "openai"
};

test("returns null when no credential is selected so environment fallback remains available", async () => {
  const deps = dependencies();
  assert.equal(await resolveAgentCredentialSecret({ ...base, credentialId: null, ...deps }), null);
  assert.equal(deps.calls.length, 0);
});

test("validates active selection, lists and decrypts within one locked transaction", async () => {
  const deps = dependencies();
  const secret = await resolveAgentCredentialSecret({ ...base, ...deps });
  assert.equal(secret, "secret-value");
  const queries = deps.calls.filter(item => item[0] === "query").map(item => item[1]);
  assert.equal(queries[0], "BEGIN");
  assert.match(queries[1], /SELECT payload FROM app_state WHERE id = 1 FOR SHARE/);
  assert.equal(queries.at(-1), "COMMIT");
  assert.equal(deps.calls.at(-1)[0], "release");
  const listCall = deps.calls.find(item => item[0] === "list");
  const getCall = deps.calls.find(item => item[0] === "get");
  assert.equal(listCall[1].agentId, "agent-1");
  assert.equal(getCall[1].agentId, "agent-1");
  assert.equal(getCall[1].credentialId, "cred-1");
  assert.equal(listCall[1].pool, getCall[1].pool);
});

test("rejects a credential that is no longer the agent's active selection", async () => {
  const deps = dependencies({ activeCredentialId: "cred-2" });
  await assert.rejects(resolveAgentCredentialSecret({ ...base, ...deps }), /no longer active/);
  assert.equal(deps.calls.some(item => item[0] === "list"), false);
  assert.ok(deps.calls.some(item => item[0] === "query" && item[1] === "ROLLBACK"));
  assert.equal(deps.calls.at(-1)[0], "release");
});

test("normalizes Gemini provider names to Google", async () => {
  const deps = dependencies({ listCredentials: async () => [{ ...credential, provider: "google" }] });
  assert.equal(await resolveAgentCredentialSecret({ ...base, provider: "gemini", ...deps }), "secret-value");
});

test("rejects provider mismatches before decrypting", async () => {
  const deps = dependencies();
  await assert.rejects(resolveAgentCredentialSecret({ ...base, provider: "anthropic", ...deps }), /does not match/);
  assert.equal(deps.calls.some(item => item[0] === "get"), false);
});

test("fails closed when the selected credential is missing or belongs to another agent", async () => {
  const deps = dependencies({ listCredentials: async () => [] });
  await assert.rejects(resolveAgentCredentialSecret({ ...base, ...deps }), /no longer exists/);
  assert.equal(deps.calls.some(item => item[0] === "get"), false);
});

test("fails closed when PostgreSQL or the decryption result is unavailable", async () => {
  await assert.rejects(resolveAgentCredentialSecret({ ...base, pool: null }), /PostgreSQL/);
  const deps = dependencies({ getSecret: async () => null });
  await assert.rejects(resolveAgentCredentialSecret({ ...base, ...deps }), /could not be decrypted/);
});

test("does not include secret material in validation errors", async () => {
  const deps = dependencies({ getSecret: async () => { throw new Error("authentication tag mismatch"); } });
  await assert.rejects(resolveAgentCredentialSecret({ ...base, ...deps }), error => {
    assert.equal(error.message.includes("secret-value"), false);
    return true;
  });
});

test("hides PostgreSQL lookup details when credential listing fails", async () => {
  const deps = dependencies({
    listCredentials: async () => { throw new Error("database password or SQL details"); }
  });
  await assert.rejects(resolveAgentCredentialSecret({ ...base, ...deps }), error => {
    assert.equal(error.message, "Could not load the selected agent credential.");
    assert.equal(error.message.includes("database password"), false);
    return true;
  });
});

test("hides decryption implementation details when credential decryption fails", async () => {
  const deps = dependencies({
    getSecret: async () => { throw new Error("authentication tag mismatch with internal detail"); }
  });
  await assert.rejects(resolveAgentCredentialSecret({ ...base, ...deps }), error => {
    assert.equal(error.message, "The selected agent credential could not be decrypted.");
    assert.equal(error.message.includes("authentication tag"), false);
    return true;
  });
});

test("hides database connection and state lookup errors", async () => {
  const connectionFailure = dependencies({ pool: { connect: async () => { throw new Error("database password leaked"); } } });
  await assert.rejects(resolveAgentCredentialSecret({ ...base, ...connectionFailure }), error => {
    assert.equal(error.message, "Could not validate the selected agent credential.");
    assert.equal(error.message.includes("database password"), false);
    return true;
  });
  const queryFailure = dependencies({
    pool: {
      connect: async () => ({
        query: async () => { throw new Error("SQL connection details"); },
        release() {}
      })
    }
  });
  await assert.rejects(resolveAgentCredentialSecret({ ...base, ...queryFailure }), /Could not validate the selected agent credential/);
});
