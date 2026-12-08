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
3. Exact session routes (`GET /api/auth/bootstrap/status`, `POST /api/auth/bootstrap`, `POST /api/auth/login`,
   `GET /api/auth/session`, `POST /api/auth/logout`) are dispatched after Basic Auth.
4. All other API requests pass through the workspace request guard. Unknown
   API routes and unsupported methods fail closed.
5. The guard validates the database-backed session and role before the runtime
   loads state using the workspace ID from the verified session.
6. The API handler runs inside request-local state. Workspace state and
   knowledge persistence use the workspace repositories and optimistic
   concurrency version already established by the request loader.

## Required configuration

- `WORKSPACE_AUTH_ENABLED=true` to activate the new boundary.
- `DATABASE_URL` pointing to PostgreSQL. When workspace auth is enabled,
  startup verifies the migration ledger and required workspace columns before
  `loadDB()` touches legacy global tables; incomplete schemas fail startup.
- To apply migrations through the controlled startup runner, set
  `APP_AUTO_MIGRATE_IDENTITY=true` and
  `APP_IDENTITY_MIGRATION_BACKUP_VERIFIED=true` only after a backup and
  isolated restore have been verified. The runner can be used while
  `WORKSPACE_AUTH_ENABLED` remains false, preserving the existing app until a
  separate cutover.
- `APP_ALLOWED_ORIGINS` set to the exact canonical HTTP(S) origin(s) of the
  Studio frontend. An empty list blocks bootstrap/login/logout mutations
  because there is no allowed Origin.
- `APP_OWNER_BOOTSTRAP_TOKEN` set to a high-entropy value of 32–512 characters
  only for the initial legacy owner claim. Remove or rotate it immediately
  after successful bootstrap.
- Existing `APP_ACCESS_USER` and `APP_ACCESS_PASSWORD` remain mandatory.
- Production cookies are Secure, HttpOnly, SameSite=Strict, and host-only.

Do not place credentials or passwords in source control or chat. Configure
secrets in the hosting provider's environment-variable settings.

## Bootstrap and rollout limitations

The one-time `POST /api/auth/bootstrap` route claims the reserved legacy
workspace only when a high-entropy `APP_OWNER_BOOTSTRAP_TOKEN` is configured.
It is protected by the existing Basic Auth gate, exact Origin/Fetch Metadata
checks, and the bounded login limiter. The claim is transactional and refuses
to run once the legacy workspace has an active membership. It is not public
registration. Remove or rotate the bootstrap token immediately after the
first owner is created. This route does not run migrations or backfill data.

The browser now has an individual sign-in/workspace-selection overlay and a
first-owner setup form in `workspace-auth-ui.js`. It probes the exact session
endpoint before revealing the app: a 404 means the feature flag is off and
preserves the legacy UI; a 401 displays sign-in; a verified session reveals the
workspace. The UI does not persist passwords or bootstrap tokens. Keep
`WORKSPACE_AUTH_ENABLED` unset/false in production until the UI is exercised
against staging, the owner bootstrap procedure is rehearsed, and
backup/restore is verified. Workspace resource-reference checks and full
two-workspace HTTP acceptance tests are present in CI. Workflow saves use POST
for creation, retain a legacy-ID lookup path, and use PUT only for existing
canonical IDs.

## Backup and production safety

Do not run migrations or enable this flag in production until a PostgreSQL
backup has been created and its restore has been verified. The migration
runner requires the explicit backup-verification environment confirmation but
does not create or verify the backup itself. Railway backup/PITR plan and cost
implications require explicit approval. No production database, environment
variable, or deployment is changed by this code.

## Tests

`test/workspace-auth-server-boundary.test.js` verifies opt-in behavior,
PostgreSQL requirement, session-route dispatch ordering, unauthenticated
rejection before workspace loading, session-derived workspace selection, and
Origin/Fetch Metadata rejection before mutation handling.
