# Workspace API runtime adapter

`workspace-api-runtime.js` adapts a Node-style incoming HTTP request to the
existing session guard and workspace request runtime.

## Request contract

Call the returned function with:

- `request`: the incoming request (method, URL or pathname, and headers).
- `handler`: the existing route handler, called only after authorization.

The adapter reads the session cookie, Origin, and Fetch Metadata headers from
the request; resolves the pathname without query parameters; invokes
`authorizeWorkspaceRequest`; and passes the verified identity into the
request-local workspace runtime. The workspace ID is never read from the
request body or headers.

The caller must inspect `result.authorization` before sending an HTTP
response. A non-OK authorization result contains the HTTP status and safe
error message. A successful result contains the route handler's value.

## Guarantees and limits

- Unknown API methods and paths fail closed through the route policy.
- Public health requests do not load workspace state or require a session.
- Private requests must have a valid database-backed session and role.
- Unsafe requests require an exact configured Origin and same-origin Fetch
  Metadata when that header is present.
- Workspace state is loaded only after successful authorization and inside
  AsyncLocalStorage request context.
- Malformed request URLs do not load tenant state.

This module is an adapter, not an HTTP server integration. It does not add
login, workspace selection, or logout endpoints; does not replace deployment
Basic Auth; does not migrate browser workflow persistence; and does not make
the application multi-tenant. Do not deploy a login or registration feature
until the adapter is wired to every API route and full HTTP integration,
nested-resource isolation, CSRF, backup/restore, and two-workspace acceptance
tests pass.
