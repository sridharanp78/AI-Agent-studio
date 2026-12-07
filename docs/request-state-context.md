# Request-local state context

The module `request-state-context.js` uses Node.js AsyncLocalStorage to hold state for one in-flight HTTP request:

- request-local application state (agents, workflows, runs, MCP configuration);
- the verified identity object returned by the session database lookup;
- the active workspace ID derived from that verified identity;
- the workspace-state version loaded for that request, used for optimistic concurrency.

This avoids a process-global mutable `db` object being shared by concurrent customers. Each request can load its own workspace payload and mutate/save that isolated object without exposing another request's state.

## Integration rule

The server must wrap each incoming request in `runWithRequestContext`, load the authenticated workspace state only after session verification, and call `setRequestIdentity` with the database-derived identity. Route handlers and helper functions must use `getRequestDb()` rather than a process-global variable. Persistence must use `getRequestWorkspaceId()` and the workspace-state repository. The loader records the version and each write must compare-and-swap it, rejecting stale snapshots instead of overwriting newer workspace changes.

The server now wraps each HTTP request in this context, but production requests still start with the existing shared default state because the Basic Auth gate remains active. A workspace-specific loader and persistence branch are prepared, including workspace-filtered knowledge-document reads/writes, but no request currently receives a workspace identity. Do not enable session login until authenticated requests load their verified workspace state and all state reads/writes, knowledge documents, nested references, and workflow execution use that context. The live Basic Auth/global-state behavior remains the default.
