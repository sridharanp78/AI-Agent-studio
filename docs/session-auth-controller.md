# Session authentication controller

`session-auth-controller.js` contains isolated handlers for one-time owner
bootstrap, login, session inspection, and logout. The HTTP server dispatches
these handlers only after the deployment-wide Basic Auth gate and only when
`WORKSPACE_AUTH_ENABLED=true`.

## Handler contract

Create the controller with a PostgreSQL pool and the exact canonical browser
origins allowed to submit authentication mutations. The returned methods accept
already-parsed request data and return `{ status, headers, body }`:

- `handleBootstrapStatus()`
- `handleBootstrap({ body, origin, secFetchSite, address })`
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

## One-time owner bootstrap

- Bootstrap status returns only an availability boolean; it does not expose user or membership details.
- Bootstrap is disabled unless `APP_OWNER_BOOTSTRAP_TOKEN` is configured with
  32–512 characters. Use a high-entropy value and keep it only in the hosting
  provider's secret settings.
- `POST /api/auth/bootstrap` requires exact allowed Origin and same-origin
  Fetch Metadata, then consumes the bounded network/account login limiter.
- The submitted bootstrap token is compared using constant-time digest
  comparison; it is never stored, logged, or returned.
- A valid token invokes the transactional legacy-workspace claim. The database
  row lock and existing-membership check make the claim one-time; no general
  registration endpoint is added.
- Success issues the first owner's session cookie. If session issuance fails
  after the owner claim commits, the owner can sign in normally.
- The endpoint returns 409 after the legacy workspace has already been claimed.
- Remove or rotate `APP_OWNER_BOOTSTRAP_TOKEN` immediately after successful
  initial setup. The endpoint then returns 404.

## Security behavior

- Login and bootstrap check exact Origin and Fetch Metadata before rate
  limiting or password verification.
- The bounded process-local network/account limiter runs before scrypt.
- Invalid credentials use one generic message; database failures return a
  generic 503 and never expose internal details.
- A successful login or bootstrap sends the opaque session token only in an
  HttpOnly, SameSite=Strict, Secure cookie (when secureCookies is enabled),
  never in JSON.
- Multiple verified workspace memberships are returned as a selection list;
  no session is created until the client submits a selected membership and
  credentials are verified again.
- Session inspection resolves the cookie against the database and returns only
  user ID/email and active workspace ID/role.
- Logout checks Origin/Fetch Metadata, revokes the token hash in the database,
  and clears the cookie.
- There is no public registration handler.

## Rollout limits

This remains a staged feature behind `WORKSPACE_AUTH_ENABLED`; production must
not enable it until the individual login UI, one-time owner bootstrap procedure,
full PostgreSQL two-workspace acceptance, and verified backup/restore are
complete. The login limiter is process-local; it is acceptable only while the
deployment remains a single process/replica. Before public password login on
multiple replicas, replace it with a shared atomic limiter or trusted edge
protection.
