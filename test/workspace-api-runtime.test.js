import test from "node:test";
import assert from "node:assert/strict";
import { createWorkspaceApiRuntime } from "../workspace-api-runtime.js";
import { SESSION_COOKIE_NAME } from "../workspace-request-guard.js";
import {
  getRequestDb,
  getRequestIdentity,
  getRequestWorkspaceId,
} from "../request-state-context.js";

const token = "t".repeat(43);
const workspaceId = "11111111-1111-4111-8111-111111111111";
const identity = {
  session_id: "session-1",
  user_id: "user-1",
  email: "owner@example.test",
  workspace_id: workspaceId,
  role: "owner",
};

function poolFor(result = identity) {
  return {
    async query(sql, params) {
      assert.match(sql, /sessions\.token_hash/);
      assert.equal(typeof params[0], "string");
      return { rows: result ? [result] : [], rowCount: result ? 1 : 0 };
    },
  };
}

function runtime(loadWorkspaceDB = async () => ({ agents: ["private-agent"] })) {
  return createWorkspaceApiRuntime({
    pool: poolFor(),
    allowedOrigins: ["https://studio.example.test"],
    loadWorkspaceDB,
  });
}

test("adapts a Node HTTP request and loads only the session workspace", async () => {
  const loaded = [];
  const run = runtime(async id => {
    loaded.push(id);
    return { agents: ["private-agent"] };
  });
  const result = await run({
    request: {
      method: "GET",
      url: "/api/agents?include=all",
      headers: { cookie: SESSION_COOKIE_NAME + "=" + token },
    },
    handler: () => ({
      workspaceId: getRequestWorkspaceId(),
      userId: getRequestIdentity().user_id,
      agents: getRequestDb().agents,
    }),
  });
  assert.deepEqual(loaded, [workspaceId]);
  assert.deepEqual(result.value, {
    workspaceId,
    userId: "user-1",
    agents: ["private-agent"],
  });
});

test("applies Origin and Fetch Metadata checks before loading mutation state", async () => {
  let loads = 0;
  const run = runtime(async () => {
    loads += 1;
    return {};
  });
  const base = {
    method: "POST",
    url: "/api/agents",
    headers: {
      cookie: SESSION_COOKIE_NAME + "=" + token,
      origin: "https://studio.example.test",
      "sec-fetch-site": "cross-site",
    },
  };
  const blocked = await run({
    request: base,
    handler: () => "must-not-run",
  });
  assert.equal(blocked.authorization.status, 403);
  assert.equal(loads, 0);

  const allowed = await run({
    request: {
      ...base,
      headers: { ...base.headers, "sec-fetch-site": "same-origin" },
    },
    handler: () => "created",
  });
  assert.equal(allowed.authorization.ok, true);
  assert.equal(allowed.value, "created");
  assert.equal(loads, 1);
});

test("detailed health requires a workspace session while unknown routes fail closed", async () => {
  let loads = 0;
  let handled = false;
  const run = createWorkspaceApiRuntime({
    pool: poolFor(),
    allowedOrigins: [],
    loadWorkspaceDB: async () => { loads += 1; return {}; },
  });
  const health = await run({
    request: { method: "GET", url: "/api/health", headers: {} },
    handler: () => { handled = true; return "must-not-run"; },
  });
  assert.equal(health.authorization.status, 401);
  assert.equal(handled, false);
  const unknown = await run({
    request: { method: "GET", url: "/api/not-a-route", headers: {} },
    handler: () => "must-not-run",
  });
  assert.equal(unknown.authorization.status, 404);
  assert.equal(loads, 0);
});

test("rejects malformed request paths without loading tenant data", async () => {
  let loads = 0;
  const run = runtime(async () => { loads += 1; return {}; });
  const result = await run({
    request: { method: "GET", url: "http://[invalid", headers: {} },
    handler: () => "must-not-run",
  });
  assert.equal(result.authorization.status, 404);
  assert.equal(loads, 0);
});
