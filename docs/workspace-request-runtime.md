# Workspace request runtime

This helper composes the tested request guard with request-local workspace
state loading. It is groundwork for the HTTP integration; it is not connected
to `server.js` and does not change production behavior.

## Execution order

1. Call the injected authorization function with the request metadata.
2. Return immediately on a denied or unavailable authorization result.
3. For public routes, invoke the handler without loading tenant state.
4. For private routes, obtain `workspace_id` only from the verified identity.
5. Enter the AsyncLocalStorage request context.
6. Load the workspace snapshot inside that context, then set it as request DB.
7. Invoke the handler while the verified identity, workspace ID, DB snapshot,
   and workspace state version (if set by the loader) remain request-local.

The incoming request object is never consulted for a workspace ID. A caller
must still wire this runtime into the HTTP server, retain the deployment access
gate during migration, configure exact allowed origins, and test every API
route before enabling individual login or registration.
