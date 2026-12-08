import test from "node:test";
import assert from "node:assert/strict";
import { createWorkspaceAuthServerBoundary } from "../workspace-auth-server-boundary.js";
import { SESSION_COOKIE_NAME } from "../workspace-request-guard.js";
import { getRequestDb, getRequestWorkspaceId } from "../request-state-context.js";

const token = "s".repeat(43);
const workspaceId = "11111111-1111-4111-8111-111111111111";
const identity = {
  session_id: "session-1",
  user_id: "user-1",
  email: "owner@example.test",
  workspace_id: workspaceId,
  role: "owner",
};

function poolFor() {
  return {
    async query(sql, params) {
      assert.match(sql, /sessions\.token_hash/);
      assert.equal(typeof params[0], "string");
      return { rows: [identity], rowCount: 1 };
    },
  };
}

function responseCapture() {
  return {
    status: null,
    headers: null,
    body: "",
    writeHead(status, headers) { this.status = status; this.headers = headers; },
    end(body = "") { this.body = body; },
  };
}

test("disabled boundary leaves existing Basic Auth-only routing untouched", () => {
  assert.equal(createWorkspaceAuthServerBoundary({ enabled: false }), null);
});

test("enabled boundary requires PostgreSQL and a workspace loader", () => {
  assert.throws(() => createWorkspaceAuthServerBoundary({ enabled: true }), /requires PostgreSQL/);
  assert.throws(() => createWorkspaceAuthServerBoundary({
    enabled: true,
    pool: poolFor(),
  }), /loadWorkspaceDB must be a function/);
});

test("session endpoints are dispatched before workspace API authorization", async () => {
  const boundary = createWorkspaceAuthServerBoundary({
    enabled: true,
    pool: poolFor(),
    allowedOrigins: ["https://studio.example.test"],
    loadWorkspaceDB: async () => { throw new Error("session endpoint must not load workspace"); },
  });
  const response = responseCapture();
  const result = await boundary.dispatch({
    request: { method: "GET", url: "/api/auth/session", headers: {} },
    response,
    handler: () => assert.fail("session route must not reach API handler"),
    sendJson: () => assert.fail("session router owns its response"),
  });
  assert.deepEqual(result, { handled: true, kind: "session" });
  assert.equal(response.status, 401);
  assert.deepEqual(JSON.parse(response.body), { authenticated: false });
});

test("private API rejects unauthenticated requests before loading state or invoking handlers", async () => {
  let loads = 0;
  let handled = false;
  const boundary = createWorkspaceAuthServerBoundary({
    enabled: true,
    pool: poolFor(),
    allowedOrigins: [],
    loadWorkspaceDB: async () => { loads += 1; return {}; },
  });
  const response = responseCapture();
  const result = await boundary.dispatch({
    request: { method: "GET", url: "/api/agents", headers: {} },
    response,
    handler: () => { handled = true; },
    sendJson: (res, status, body) => { res.writeHead(status, {}); res.end(JSON.stringify(body)); },
  });
  assert.deepEqual(result, { handled: true, authorized: false });
  assert.equal(response.status, 401);
  assert.equal(handled, false);
  assert.equal(loads, 0);
});

test("authenticated API loads the database selected by the verified session", async () => {
  const loaded = [];
  const boundary = createWorkspaceAuthServerBoundary({
    enabled: true,
    pool: poolFor(),
    allowedOrigins: [],
    loadWorkspaceDB: async id => {
      loaded.push(id);
      return { agents: [{ id: "workspace-agent" }], workflows: [], knowledge: [] };
    },
  });
  const response = responseCapture();
  let handled = false;
  const result = await boundary.dispatch({
    request: {
      method: "GET",
      url: "/api/agents",
      headers: { cookie: SESSION_COOKIE_NAME + "=" + token },
    },
    response,
    handler: () => {
      handled = true;
      return {
        workspaceId: getRequestWorkspaceId(),
        agentIds: getRequestDb().agents.map(agent => agent.id),
      };
    },
    sendJson: (res, status, body) => { res.writeHead(status, {}); res.end(JSON.stringify(body)); },
  });
  assert.equal(result.authorized, true);
  assert.equal(handled, true);
  assert.deepEqual(loaded, [workspaceId]);
  assert.deepEqual(result.value, { workspaceId, agentIds: ["workspace-agent"] });
});

test("cross-origin mutation is rejected before workspace loading", async () => {
  let loads = 0;
  let handled = false;
  const boundary = createWorkspaceAuthServerBoundary({
    enabled: true,
    pool: poolFor(),
    allowedOrigins: ["https://studio.example.test"],
    loadWorkspaceDB: async () => { loads += 1; return {}; },
  });
  const response = responseCapture();
  const result = await boundary.dispatch({
    request: {
      method: "POST",
      url: "/api/agents",
      headers: {
        cookie: SESSION_COOKIE_NAME + "=" + token,
        origin: "https://evil.example.test",
        "sec-fetch-site": "cross-site",
      },
    },
    response,
    handler: () => { handled = true; },
    sendJson: (res, status, body) => { res.writeHead(status, {}); res.end(JSON.stringify(body)); },
  });
  assert.equal(result.authorized, false);
  assert.equal(response.status, 403);
  assert.equal(handled, false);
  assert.equal(loads, 0);
});
