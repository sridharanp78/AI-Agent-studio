import test from "node:test";
import assert from "node:assert/strict";
import { resolveWorkspaceRoutePolicy, listWorkspaceRoutePolicies } from "../workspace-route-policy.js";
import { workspaceActionMinimumRole } from "../workspace-authorization.js";

test("every current workspace API route has an explicit permission action", () => {
  const policies = listWorkspaceRoutePolicies();
  assert.ok(policies.length >= 18);
  for (const policy of policies) {
    assert.ok(workspaceActionMinimumRole(policy.action), `Missing minimum role for ${policy.method} ${policy.pattern}`);
  }
  assert.deepEqual(resolveWorkspaceRoutePolicy("GET", "/api/health"), { action: "read", public: false });
  assert.deepEqual(resolveWorkspaceRoutePolicy("POST", "/api/agents"), { action: "create_agent", public: false });
  assert.deepEqual(resolveWorkspaceRoutePolicy("PATCH", "/api/agents/agent-123"), { action: "update_agent", public: false });
  assert.deepEqual(resolveWorkspaceRoutePolicy("DELETE", "/api/workflows/workflow-123"), { action: "delete_workflow", public: false });
});

test("unknown API methods and paths fail closed", () => {
  assert.equal(resolveWorkspaceRoutePolicy("GET", "/api/unknown"), null);
  assert.equal(resolveWorkspaceRoutePolicy("POST", "/api/agents/agent-1"), null);
  assert.deepEqual(resolveWorkspaceRoutePolicy("GET", "/api/workflows/run"), { action: "read", public: false });
  assert.equal(resolveWorkspaceRoutePolicy("DELETE", "/api/health"), null);
});

test("read routes are read-only while mutations require the correct named action", () => {
  assert.equal(resolveWorkspaceRoutePolicy("GET", "/api/agents").action, "read");
  assert.equal(resolveWorkspaceRoutePolicy("POST", "/api/agents").action, "create_agent");
  assert.equal(resolveWorkspaceRoutePolicy("GET", "/api/knowledge").action, "read");
  assert.equal(resolveWorkspaceRoutePolicy("POST", "/api/knowledge").action, "manage_knowledge");
  assert.equal(resolveWorkspaceRoutePolicy("POST", "/api/workflows/run").action, "run_workflow");
  assert.equal(resolveWorkspaceRoutePolicy("POST", "/api/chat").action, "chat");
});

test("session endpoints bypass workspace sessions but remain explicitly classified", () => {
  assert.deepEqual(resolveWorkspaceRoutePolicy("GET", "/api/auth/bootstrap/status"), { action: "read", public: true });
  assert.deepEqual(resolveWorkspaceRoutePolicy("POST", "/api/auth/bootstrap"), { action: "read", public: true });
  assert.deepEqual(resolveWorkspaceRoutePolicy("POST", "/api/auth/login"), { action: "read", public: true });
  assert.deepEqual(resolveWorkspaceRoutePolicy("GET", "/api/auth/session"), { action: "read", public: true });
  assert.deepEqual(resolveWorkspaceRoutePolicy("POST", "/api/auth/logout"), { action: "read", public: true });
  assert.equal(resolveWorkspaceRoutePolicy("POST", "/api/auth/bootstrap/status"), null);
  assert.equal(resolveWorkspaceRoutePolicy("GET", "/api/auth/bootstrap"), null);
  assert.equal(resolveWorkspaceRoutePolicy("GET", "/api/auth/login"), null);
  assert.equal(resolveWorkspaceRoutePolicy("DELETE", "/api/auth/logout"), null);
});
