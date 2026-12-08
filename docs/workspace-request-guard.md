# Workspace request guard

This module composes the existing session authenticator, route policy, and role
authorization into one testable API-request decision.

## Guarantees provided by the module

- Reads one opaque session cookie named `ai_agent_studio_session`; duplicate,
  malformed, oversized, or invalid tokens fail closed.
- Uses the database-backed session lookup. The active workspace and role come
  from the authenticated session/membership query, never from request JSON,
  query parameters, or a client-supplied workspace header.
- Applies the explicit method/path policy and rejects unknown API routes.
- Applies the route's minimum workspace role.
- Requires an exact configured Origin for unsafe methods and rejects
  cross-site Fetch Metadata.
- Provides host-only, HttpOnly, Secure (in production), SameSite=Strict cookie
  serialization and clearing helpers.

## Deliberate integration status

This module is not yet connected to `server.js`. Production continues to use
the deployment-wide Basic Auth gate and global legacy application state. Do
not enable account registration or advertise multi-tenant support based on
this helper alone.

## Remaining server integration gates

1. Add explicit login, workspace selection, and logout HTTP endpoints. Login
   must use the existing password/session service; responses must never
   expose password hashes or raw tokens except through the HttpOnly cookie.
2. Verify configured app origin(s), require CSRF validation for mutations, and
   keep the Basic Auth compatibility gate until all routes have been moved.
3. Resolve the session before entering request-local context; load the
   workspace state and workspace knowledge using only the verified session
   workspace ID.
4. Pass the identity into request context, enforce this guard on every API
   route, and ensure no legacy global-state path is reachable for authenticated
   workspace requests.
5. Validate nested references (agent/workflow/knowledge/MCP) against the same
   workspace before reads, writes, or execution.
6. Add full HTTP integration tests for login, logout, expiry, revocation,
   CSRF, and two-workspace isolation before any production cutover.
7. Complete and verify a database backup/restore procedure before migrating
   existing production data.

The helper's tests are not a substitute for HTTP-level enforcement.
