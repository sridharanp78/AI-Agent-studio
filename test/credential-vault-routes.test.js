import test from "node:test";
import assert from "node:assert/strict";
import { matchCredentialRoute } from "../credential-vault-routes.js";

const agentId = "a13f8d2e-5b74-4f0c-9a21-8b7c6d5e4f30";
const credentialId = "d4c3b2a1-9876-4abc-8def-0123456789ab";

test("matches credential collection routes for UUID agent IDs", () => {
  assert.deepEqual(matchCredentialRoute(`/api/agents/${agentId}/credentials`), {
    type: "collection", agentId
  });
});

test("matches active credential routes for UUID agent IDs", () => {
  assert.deepEqual(matchCredentialRoute(`/api/agents/${agentId}/credentials/active`), {
    type: "active", agentId
  });
});

test("matches credential item routes and captures both UUIDs", () => {
  assert.deepEqual(matchCredentialRoute(`/api/agents/${agentId}/credentials/${credentialId}`), {
    type: "item", agentId, credentialId
  });
});

test("does not match malformed or unrelated paths", () => {
  assert.equal(matchCredentialRoute("/api/agents/not valid/credentials"), null);
  assert.equal(matchCredentialRoute("/api/agents/" + agentId + "/credentials/active/extra"), null);
  assert.equal(matchCredentialRoute("/api/other/" + agentId), null);
});
