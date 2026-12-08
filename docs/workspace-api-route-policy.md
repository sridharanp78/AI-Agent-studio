# Workspace API route authorization policy

This file documents the explicit action required by each current API route and
provides a fail-closed lookup for the future authenticated request middleware.

## Current route policy

| API route | Action | Minimum role |
| --- | --- | --- |
| GET /api/health | read (detailed health response; requires workspace session) | viewer |
| GET /api/mcp/servers | manage_mcp_servers | admin |
| POST /api/mcp/servers | manage_mcp_servers | admin |
| DELETE /api/mcp/servers/:id | manage_mcp_servers | admin |
| GET /api/knowledge | read | viewer |
| POST /api/knowledge | manage_knowledge | member |
| DELETE /api/knowledge/:id | manage_knowledge | member |
| GET /api/agents | read | viewer |
| POST /api/agents | create_agent | member |
| PATCH /api/agents/:id | update_agent | member |
| DELETE /api/agents/:id | delete_agent | member |
| POST /api/workflows/run | run_workflow | member |
| GET /api/workflows | read | viewer |
| POST /api/workflows | create_workflow | member |
| GET /api/workflows/:id | read | viewer |
| PUT/PATCH /api/workflows/:id (existing ID only; missing ID returns 404) | update_workflow | member |
| DELETE /api/workflows/:id | delete_workflow | member |
| POST /api/chat | chat | member |

The route lookup returns `null` for unrecognized API methods or paths. The
future middleware must reject such requests rather than treating them as
authenticated by default.

## Health endpoint boundary

The unauthenticated minimal liveness response is returned directly by the outer HTTP handler before the workspace API router. The same path with deployment Basic Auth reaches the detailed health response; that detailed response is not public to the workspace-session guard and must run under a verified workspace context. This prevents the detailed `knowledgeConfigured` field from reading the legacy global database outside a workspace request.

## Important implementation status

This policy module is not yet wired into `server.js`. It is a reviewed,
testable authorization map, not an enforcement boundary. The production server
still uses the deployment-wide Basic Auth gate and a shared default state
object. It does not yet resolve a database session per request, load the
session's workspace state, check this action against the user's membership
role, or scope all nested resource references to that workspace.

Do not enable a user-login or multi-tenant mode based only on this module.
Before cutover, the request handler must:

1. Resolve a valid HttpOnly session from the database and verify the active
   membership and active workspace on every request.
2. Resolve the route policy and enforce its minimum role. Unknown API routes
   must fail closed.
3. Load state using the server-derived workspace ID, never a client-supplied
   workspace ID, and initialize request-local state rather than sharing the
   global `defaultDb` object.
4. Scope agent, workflow, run, knowledge, MCP, and integration references to
   the same workspace. In particular, validate `agentId`, `knowledgeIds`,
   workflow-to-agent links, and all execution inputs before use.
5. Persist state and knowledge with workspace-qualified repository methods
   and handle optimistic concurrency conflicts without silently retrying stale
   writes.
6. Add HTTP-level negative tests proving that user A cannot read, update,
   delete, execute, or reference user B's resources through any route.
7. Keep the existing Basic Auth behavior until a verified database backup and
   restore procedure exists and the full route-level cutover has passed.

## Test coverage

`test/workspace-route-policy.test.js` verifies that every declared action has
a known minimum role, representative route mappings are correct, and unknown
API methods/paths return no policy. It does not claim that HTTP enforcement is
already active.
