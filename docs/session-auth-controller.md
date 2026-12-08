# Session authentication controller

`session-auth-controller.js` contains isolated handlers for login, session
inspection, and logout. It is not currently registered in `server.js`.

## Handler contract

Create the controller with a PostgreSQL pool and the exact canonical browser
origins allowed to submit authentication mutations. The returned methods accept
already-parsed request data and return `{ status, headers, body }`:

- `handleLogin({ body, origin, secFetchSite, address })`
- `handleSession({ cookieHeader })`
- `handleLogout({ cookieHeader, origin, secFetchSite })`

The HTTP adapter must:
- Preserve the current deployment-wide Basic Auth check before invoking any
  handler.
- Enforce the existing request body size limit before JSON parsing.
- Pass `req.socket.remoteAddress` as the limiter address; do not trust
  client-supplied forwarding headers.
- Pass the request's Origin and Sec-Fetch-Site values without normalization.
- Copy the returned status and headers, then serialize the returned body.
- Keep all authentication responses non-cacheable.

## Security behavior

- Login checks exact Origin and Fetch Metadata before rate limiting or password
  verification.
- The bounded process-local network/account limiter runs before scrypt.
- Invalid credentials use one generic message; database failures return a
  generic 503 and never expose internal details.
- A successful login sends the opaque session token only in an HttpOnly,
  SameSite=Strict, Secure cookie (when secureCookies is enabled), never in JSON.
- Multiple verified workspace memberships are returned as a selection list;
  no session is created until the client submits a selected membership and
  credentials are verified again.
- Session inspection resolves the cookie against the database and returns only
  user ID/email and active workspace ID/role.
- Logout checks Origin/Fetch Metadata, revokes the token hash in the database,
  and clears the cookie.
- There is no registration handler.

## Rollout limits

This module is tested groundwork, not a production login feature. It is not
wired into `server.js`, and it does not change deployment Basic Auth or
workspace request authorization. The login limiter is process-local; it is
acceptable only while the deployment remains a single process/replica. Before
public password login on multiple replicas, replace it with a shared atomic
limiter or trusted edge protection. Keep production private APIs on the
existing Basic Auth/global-state path until every route is integrated with
session authorization and workspace-scoped state, the workflow create/update
migration is complete, two-workspace negative tests pass, and backup/restore
has been verified.
