const ROUTES = [
  { method: "GET", pattern: /^\/api\/health$/, action: "read" },
  // These routes bypass workspace-session authorization only; deployment Basic Auth remains mandatory.
  { method: "GET", pattern: /^\/api\/auth\/bootstrap\/status$/, action: "read", public: true },
  { method: "POST", pattern: /^\/api\/auth\/bootstrap$/, action: "read", public: true },
  { method: "POST", pattern: /^\/api\/auth\/login$/, action: "read", public: true },
  { method: "GET", pattern: /^\/api\/auth\/session$/, action: "read", public: true },
  { method: "POST", pattern: /^\/api\/auth\/logout$/, action: "read", public: true },
  { method: "GET", pattern: /^\/api\/mcp\/servers$/, action: "manage_mcp_servers" },
  { method: "POST", pattern: /^\/api\/mcp\/servers$/, action: "manage_mcp_servers" },
  { method: "DELETE", pattern: /^\/api\/mcp\/servers\/[\w-]+$/, action: "manage_mcp_servers" },
  { method: "GET", pattern: /^\/api\/knowledge$/, action: "read" },
  { method: "POST", pattern: /^\/api\/knowledge$/, action: "manage_knowledge" },
  { method: "DELETE", pattern: /^\/api\/knowledge\/[\w-]+$/, action: "manage_knowledge" },
  { method: "GET", pattern: /^\/api\/agents$/, action: "read" },
  { method: "POST", pattern: /^\/api\/agents$/, action: "create_agent" },
  { method: "PATCH", pattern: /^\/api\/agents\/[\w-]+$/, action: "update_agent" },
  { method: "DELETE", pattern: /^\/api\/agents\/[\w-]+$/, action: "delete_agent" },
  { method: "POST", pattern: /^\/api\/workflows\/run$/, action: "run_workflow" },
  { method: "GET", pattern: /^\/api\/workflows$/, action: "read" },
  { method: "POST", pattern: /^\/api\/workflows$/, action: "create_workflow" },
  { method: "GET", pattern: /^\/api\/workflows\/[\w-]+$/, action: "read" },
  { method: "PUT", pattern: /^\/api\/workflows\/[\w-]+$/, action: "update_workflow" },
  { method: "PATCH", pattern: /^\/api\/workflows\/[\w-]+$/, action: "update_workflow" },
  { method: "DELETE", pattern: /^\/api\/workflows\/[\w-]+$/, action: "delete_workflow" },
  { method: "POST", pattern: /^\/api\/chat$/, action: "chat" },
];

export function resolveWorkspaceRoutePolicy(method, pathname) {
  const normalizedMethod = String(method || "GET").toUpperCase();
  if (typeof pathname !== "string" || !pathname.startsWith("/api/")) return null;
  const route = ROUTES.find(candidate => candidate.method === normalizedMethod && candidate.pattern.test(pathname));
  return route ? Object.freeze({ action: route.action, public: Boolean(route.public) }) : null;
}

export function listWorkspaceRoutePolicies() {
  return ROUTES.map(({ method, pattern, action, public: isPublic }) => ({
    method,
    pattern: pattern.source,
    action,
    public: Boolean(isPublic),
  }));
}
