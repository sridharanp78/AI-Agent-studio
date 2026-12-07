# Request-local state context

The module `request-state-context.js` uses Node.js AsyncLocalStorage to hold state for one in-flight HTTP request:

- request-local application state (agents, workflows, runs, MCP configuration);
- the verified identity object returned by the session database lookup;
- the active workspace ID derived from that verified identity.

This avoids a process-global mutable `db` object being shared by concurrent customers. Each request can load its own workspace payload and mutate/save that isolated object without exposing another request's state.

## Integration rule

The server must wrap each incoming request in `runWithRequestContext`, load the authenticated workspace state only after session verification, and call `setRequestIdentity` with the database-derived identity. Route handlers and helper functions must use `getRequestDb()` rather than a process-global variable. Persistence must use `getRequestWorkspaceId()` and the workspace-state repository.

The module is not wired into the live server yet. Do not enable session login until all state reads/writes, knowledge documents, nested references, and workflow execution use the verified request context. The existing Basic Auth/global-state runtime remains unchanged.
