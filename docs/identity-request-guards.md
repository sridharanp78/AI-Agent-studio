# Session cookie and CSRF request guards

The module `identity-request-context.js` provides reusable primitives for the future HTTP session layer:

- Production uses the host-only `__Host-ai_agent_studio_session` cookie name with Secure, HttpOnly, Path=/, SameSite=Lax, and no Domain attribute.
- Development uses a non-prefixed cookie without Secure only when explicitly configured as non-production.
- Duplicate cookie names are rejected to avoid ambiguous token selection.
- Session tokens are syntax-checked before the database lookup.
- The request identity is resolved by the session service; user/workspace/role values come from database joins, not request headers.
- Unsafe HTTP methods require an exact configured Origin and, when present, same-origin Fetch Metadata.

## Integration requirements

The HTTP handler must:
1. Keep `IDENTITY_AUTH_ENABLED` disabled until the full route authorization path is ready.
2. Set the cookie only after `loginWithPassword` returns a valid session; never return the bearer token in JSON.
3. Clear the cookie on logout and revoke the corresponding database session.
4. Call `assertSameOriginRequest` before every state-changing session-authenticated request.
5. Resolve the identity context from the cookie for every request and pass only its verified workspace ID/role to repository functions.
6. Keep the existing Basic Auth fallback until the account bootstrap, secure login UI, route-level membership checks, and two-tenant negative tests are deployed and verified.

These helpers are not currently connected to production request handlers and do not change live authentication.
