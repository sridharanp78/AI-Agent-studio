function invalidReference(message) {
  const error = new Error(message);
  error.code = "INVALID_WORKSPACE_REFERENCE";
  error.statusCode = 400;
  return error;
}

/** Validate every requested knowledge ID against the already workspace-scoped state. */
export function validateWorkspaceKnowledgeIds(value, documents) {
  if (!Array.isArray(value) || value.length > 50) {
    throw invalidReference("Knowledge document assignments must be an array of at most 50 workspace documents.");
  }
  if (value.some(id => typeof id !== "string" || !id.trim() || id.length > 200)) {
    throw invalidReference("A knowledge document assignment is invalid.");
  }
  const available = new Set((Array.isArray(documents) ? documents : []).map(document => String(document?.id)));
  if (value.some(id => !available.has(id))) {
    throw invalidReference("An assigned knowledge document is not available in this workspace.");
  }
  return [...new Set(value)];
}

/** Validate agent tool permissions against workspace plus explicitly configured environment MCP servers. */
export function validateWorkspaceMcpTools(value, servers) {
  if (!Array.isArray(value) || value.length > 20) {
    throw invalidReference("MCP tool permissions must be an array of at most 20 tools.");
  }
  const configured = Array.isArray(servers) ? servers : [];
  return value.map(permission => {
    if (!permission || typeof permission !== "object" || Array.isArray(permission) ||
        typeof permission.server !== "string" || typeof permission.tool !== "string") {
      throw invalidReference("An assigned MCP tool is not available in this workspace.");
    }
    const serverName = permission.server.trim();
    const toolName = permission.tool.trim();
    if (!serverName || serverName.length > 80 || !toolName || toolName.length > 100) {
      throw invalidReference("An assigned MCP tool is not available in this workspace.");
    }
    const server = configured.find(item => item?.name === serverName);
    if (!server || !Array.isArray(server.allowedTools) || !server.allowedTools.includes(toolName)) {
      throw invalidReference("An assigned MCP tool is not available in this workspace.");
    }
    return { server: serverName, tool: toolName };
  }).filter((permission, index, all) =>
    all.findIndex(item => item.server === permission.server && item.tool === permission.tool) === index
  );
}

/** Empty links are allowed; non-empty agent IDs must resolve in the active workspace. */
export function validateWorkspaceAgentId(value, agents) {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string" || value.length > 120) {
    throw invalidReference("The linked agent is not available in this workspace.");
  }
  if (!(Array.isArray(agents) ? agents : []).some(agent => String(agent?.id) === value)) {
    throw invalidReference("The linked agent is not available in this workspace.");
  }
  return value;
}
