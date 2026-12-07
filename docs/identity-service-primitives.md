# Identity service primitives

The module at `identity-service.js` adds database-backed primitives for a future account/session layer:

- Normalizes email addresses and creates an owner, workspace, active owner membership, and empty workspace-state row in one PostgreSQL transaction.
- Hashes passwords with Node.js scrypt (N=32768, r=8, p=1, 16-byte random salt, 64-byte derived key).
- Issues 256-bit random opaque session tokens and stores only their SHA-256 hashes.
- Resolves a session only while its user, workspace, and membership are active and its expiry has not passed.
- Revokes sessions by token hash.
- Restricts session issuance to an active membership in the requested workspace.

## Required integration work

These primitives are not wired into HTTP routes. The legacy-workspace claim must be invoked only after the caller authenticates through the existing deployment-wide Basic Auth gate; it refuses to proceed once any membership exists on that workspace. Before enabling account login, the application still needs secure cookie handling (HttpOnly, Secure, SameSite), CSRF/Origin protection, login rate limits, password reset and invitation flows, session rotation/revocation behavior, and server-side role checks on every route.

The workspace ID passed to session creation must come from a trusted server-side authorization decision, not directly from browser input. A login flow must authenticate the password first, then select only a workspace where that user has an active membership.

Do not remove the shared Basic Auth gate or enable registration until the identity service, route authorization, full tenant scoping, and two-workspace negative tests are integrated and the production backup/restore prerequisite is satisfied.
