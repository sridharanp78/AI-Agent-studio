const ROLE_RANK = Object.freeze({
  viewer: 0,
  member: 1,
  admin: 2,
  owner: 3,
});

const ACTION_MINIMUM_ROLE = Object.freeze({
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
});

export function hasWorkspacePermission(identity, action) {
  if (!identity || typeof identity !== "object" || !ROLE_RANK.hasOwnProperty(identity.role)) return false;
  const minimumRole = ACTION_MINIMUM_ROLE[action];
  if (!minimumRole) return false;
  return ROLE_RANK[identity.role] >= ROLE_RANK[minimumRole];
}

export function assertWorkspacePermission(identity, action) {
  if (!identity || typeof identity !== "object" || !identity.user_id || !identity.workspace_id) {
    const error = new Error("An authenticated workspace session is required");
    error.code = "AUTHENTICATION_REQUIRED";
    error.statusCode = 401;
    throw error;
  }
  if (!hasWorkspacePermission(identity, action)) {
    const error = new Error("Your workspace role does not allow this action");
    error.code = "WORKSPACE_PERMISSION_DENIED";
    error.statusCode = 403;
    throw error;
  }
  return true;
}

export function workspaceRoleRank(role) {
  return Object.prototype.hasOwnProperty.call(ROLE_RANK, role) ? ROLE_RANK[role] : -1;
}

export function workspaceActionMinimumRole(action) {
  return ACTION_MINIMUM_ROLE[action] || null;
}
