# Opt-in workspace authentication HTTP integration

The HTTP server now has a staged, opt-in integration for database-backed sessions
and workspace-scoped API requests.

## Activation boundary

Set `WORKSPACE_AUTH_ENABLED=true` only after completing the rollout gates below.
The default is disabled. When disabled, the existing deployment-wide Basic Auth
behavior and legacy state path remain unchanged.

When enabled:

1. The server requires `DATABASE_URL` and PostgreSQL at startup.
2. Deployment-wide Basic Auth is still checked before any session route or
   private API route. Static assets remain behind Basic Auth.
3. Exact session routes (`POST /api/auth/login`, `GET /api/auth/session`,
   `POST /api/auth/logout`) are dispatched after Basic Auth.
4. All other API requests pass through the workspace request guard. Unknown
   API routes and unsupported methods fail closed.
5. The guard validates the database-backed session and role before the runtime
   loads state using the workspace ID from the verified session.
6. The API handler runs inside request-local state. Workspace state and
   knowledge persistence use the workspace repositories and optimistic
   concurrency version already established by the request loader.

## Required configuration

- `WORKSPACE_AUTH_ENABLED=true` to activate the new boundary.
- `DATABASE_URL` pointing to PostgreSQL with migrations 001, 002, and 003
  applied after a verified backup.
- `APP_ALLOWED_ORIGINS` set to the exact canonical HTTP(S) origin(s) of the
  Studio frontend. An empty list blocks login/logout mutations because there
  is no allowed Origin.
- Existing `APP_ACCESS_USER` and `APP_ACCESS_PASSWORD` remain mandatory.
- Production cookies are Secure, HttpOnly, SameSite=Strict, and host-only.

Do not place credentials or passwords in source control or chat. Configure
secrets in the hosting provider's environment-variable settings.

## Bootstrap and rollout limitations

This integration does not create an owner, expose registration, backfill data,
run migrations, or automatically claim the legacy workspace. The one-time
owner bootstrap/legacy claim must be completed through a separately reviewed,
operator-authenticated procedure before any user can sign in.

The existing browser UI still uses the deployment-wide Basic Auth flow and
does not yet provide the individual-account login/workspace-selection screens.
Therefore keep `WORKSPACE_AUTH_ENABLED` unset/false in production until the
owner bootstrap, login UI, cross-workspace resource-reference checks, and full
HTTP acceptance tests are complete. Workflow saves now use POST for creation,
retain a legacy-ID lookup path, and use PUT only for existing canonical IDs.

## Backup and production safety

Do not enable this flag in production until a PostgreSQL backup has been
created and its restore has been verified. Railway backup/PITR plan and cost
implications require explicit approval. No production database, environment
variable, or deployment is changed by this code.

## Tests

`test/workspace-auth-server-boundary.test.js` verifies opt-in behavior,
PostgreSQL requirement, session-route dispatch ordering, unauthenticated
rejection before workspace loading, session-derived workspace selection, and
Origin/Fetch Metadata rejection before mutation handling.
