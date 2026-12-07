import test from "node:test";
import assert from "node:assert/strict";
import {
  assertWorkspacePermission,
  hasWorkspacePermission,
  workspaceActionMinimumRole,
  workspaceRoleRank,
} from "../workspace-authorization.js";

const identities = {
  viewer: { user_id: "user-1", workspace_id: "workspace-1", role: "viewer" },
  member: { user_id: "user-2", workspace_id: "workspace-1", role: "member" },
  admin: { user_id: "user-3", workspace_id: "workspace-1", role: "admin" },
  owner: { user_id: "user-4", workspace_id: "workspace-1", role: "owner" },
};

test("workspace role hierarchy allows only the minimum required role", () => {
  assert.equal(workspaceRoleRank("viewer"), 0);
  assert.equal(workspaceRoleRank("member"), 1);
  assert.equal(workspaceRoleRank("admin"), 2);
  assert.equal(workspaceRoleRank("owner"), 3);
  assert.equal(workspaceRoleRank("unknown"), -1);

  for (const role of ["viewer", "member", "admin", "owner"]) {
    assert.equal(hasWorkspacePermission(identities[role], "read"), true);
  }
  assert.equal(hasWorkspacePermission(identities.viewer, "create_agent"), false);
  assert.equal(hasWorkspacePermission(identities.member, "create_agent"), true);
  assert.equal(hasWorkspacePermission(identities.member, "manage_integrations"), false);
  assert.equal(hasWorkspacePermission(identities.admin, "manage_integrations"), true);
  assert.equal(hasWorkspacePermission(identities.admin, "manage_billing"), false);
  assert.equal(hasWorkspacePermission(identities.owner, "manage_billing"), true);
});

test("every sensitive workspace action has an explicit minimum role", () => {
  const expected = {
    read: "viewer",
    chat: "member",
    run_workflow: "member",
    create_agent: "member",
    update_agent: "member",
    delete_agent: "member",
    create_workflow: "member",
    update_workflow: "member",
    delete_workflow: "member",
    manage_knowledge: "member",
    manage_mcp_servers: "admin",
    manage_integrations: "admin",
    manage_members: "admin",
    manage_workspace_settings: "admin",
    manage_billing: "owner",
    delete_workspace: "owner",
    transfer_ownership: "owner",
  };
  for (const [action, role] of Object.entries(expected)) {
    assert.equal(workspaceActionMinimumRole(action), role);
  }
  assert.equal(workspaceActionMinimumRole("unknown_action"), null);
  assert.equal(hasWorkspacePermission(identities.owner, "unknown_action"), false);
});

test("permission assertion distinguishes unauthenticated from insufficient role", () => {
  assert.throws(
    () => assertWorkspacePermission(null, "read"),
    error => error.code === "AUTHENTICATION_REQUIRED" && error.statusCode === 401,
  );
  assert.throws(
    () => assertWorkspacePermission(identities.viewer, "create_workflow"),
    error => error.code === "WORKSPACE_PERMISSION_DENIED" && error.statusCode === 403,
  );
  assert.equal(assertWorkspacePermission(identities.member, "run_workflow"), true);
});
