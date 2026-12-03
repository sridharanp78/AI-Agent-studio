import test from "node:test";
import assert from "node:assert/strict";
import { resolveAgentCredentialSecret } from "../credential-vault-runtime.js";

const credential = { id: "cred-1", provider: "openai", name: "Production key" };
function dependencies(overrides = {}) {
  const calls = [];
  return {
    calls,
    listCredentials: async args => { calls.push(["list", args]); return [credential]; },
    getSecret: async args => { calls.push(["get", args]); return "secret-value"; },
    ...overrides
  };
}
const base = {
  pool: { query() {} },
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

test("loads and decrypts the credential only for the supplied agent scope", async () => {
  const deps = dependencies();
  const secret = await resolveAgentCredentialSecret({ ...base, ...deps });
  assert.equal(secret, "secret-value");
  assert.equal(deps.calls[0][1].agentId, "agent-1");
  assert.equal(deps.calls[1][1].agentId, "agent-1");
  assert.equal(deps.calls[1][1].credentialId, "cred-1");
});

test("normalizes Gemini provider names to Google", async () => {
  const deps = dependencies({ listCredentials: async () => [{ ...credential, provider: "google" }] });
  assert.equal(await resolveAgentCredentialSecret({ ...base, provider: "gemini", ...deps }), "secret-value");
});

test("rejects provider mismatches before decrypting", async () => {
  const deps = dependencies();
  await assert.rejects(resolveAgentCredentialSecret({ ...base, provider: "anthropic", ...deps }), /does not match/);
  assert.equal(deps.calls.length, 1);
});

test("fails closed when the selected credential is missing or belongs to another agent", async () => {
  const deps = dependencies({ listCredentials: async () => [] });
  await assert.rejects(resolveAgentCredentialSecret({ ...base, ...deps }), /no longer exists/);
  assert.equal(deps.calls.length, 0);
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
