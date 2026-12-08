# Identity and Tenant Isolation Implementation Plan

## Current production boundary

The application currently uses one deployment-wide HTTP Basic Authentication credential pair:
- `APP_ACCESS_USER`
- `APP_ACCESS_PASSWORD`

This is a shared access gate only. It is not an individual account system and does not provide tenant ownership, roles, per-user audit identity, or workspace isolation. The persistence layer currently stores application state in one global PostgreSQL `app_state` row (or one local JSON file), with knowledge documents stored separately. All authenticated users therefore share the same application data. The safe transition requires moving the state payload into one `workspace_state` row per workspace before requests can select tenant-specific data.

`APP_ALLOWED_ORIGINS` is parsed at server startup as a comma-separated list of canonical HTTP(S) origins. Invalid entries fail startup rather than being normalized or silently ignored. An empty value means no cross-origin session mutations are permitted. The session router and workspace request runtime are now integrated behind the disabled-by-default `WORKSPACE_AUTH_ENABLED` flag. The existing deployment-wide Basic Auth gate remains first. When the flag is off, the legacy app path is unchanged.

## Current implementation status (2026-12-08)

- Migrations 001–003, an advisory-lock-protected startup runner, and workspace
  repositories are implemented and covered by PostgreSQL tests, but have
  **not** been applied to production. The runner requires both an explicit
  auto-migrate flag and an operator confirmation that backup/restore was
  verified.
- The HTTP server can enforce database sessions, roles, CSRF/Origin checks, and
  per-request workspace state when `WORKSPACE_AUTH_ENABLED=true`; this flag
  remains off in production.
- The one-time `POST /api/auth/bootstrap` handler is available only behind the
  same Basic Auth gate and requires a high-entropy `APP_OWNER_BOOTSTRAP_TOKEN`
  of 32–512 characters. It claims the reserved legacy workspace once; it is
  not open registration. Remove or rotate the token after the initial owner is
  created.
- A real two-workspace HTTP integration test runs against PostgreSQL in CI and
  verifies cross-workspace agent, workflow, knowledge, MCP, chat, and execution
  requests fail closed.
- Individual login/workspace-selection and first-owner setup UI are now
  implemented in the repository with browser tests; staging rehearsal and a
  complete rollout procedure are still outstanding.
- Production remains on deployment-wide Basic Auth and the legacy global
  `app_state` path. A read-only Railway backup inspection currently reports
  zero database backups and zero backup schedules. No backup/PITR setting has
  been changed; plan/cost changes require explicit approval.

Do not advertise this deployment as a multi-user SaaS product until the isolation and authorization work below is implemented and independently tested.

## Data that must be tenant-scoped

The current server state contains these top-level collections:
- `agents`
- `workflows`
- `runs`
- `knowledge` (PostgreSQL `knowledge_documents` rows when PostgreSQL is enabled)
- `mcpServers`

In addition, every nested reference must be checked against the caller's workspace: agent-to-workflow references, agent knowledge assignments, workflow agent references, workflow run inputs/outputs, saved template/customization data, and integration configuration. Secrets must remain server-side and should be referenced by workspace-owned secret records or deployment-managed secret references, never copied into browser state or workflow payloads.

## Target identity model

Use a small, explicit relational model:
- `users`: UUID, normalized unique email, password hash, status, created/updated timestamps.
- `workspaces`: UUID, display name, created/updated timestamps.
- `workspace_memberships`: workspace ID, user ID, role, membership status; unique(workspace_id, user_id).
- `sessions`: hashed opaque session token, user ID, active workspace ID, expiry, revocation timestamp, created timestamp.
- `workspace_invites` (later phase): hashed invite token, workspace ID, invited email, role, expiry, accepted timestamp.

Use a modern password hash (Argon2id preferred; scrypt is an acceptable built-in Node fallback with calibrated parameters). Never store plaintext passwords. Session cookies must be Secure, HttpOnly, SameSite=Lax or stricter, and rotated at login and privilege changes. Protect state-changing cookie-authenticated requests with CSRF tokens and Origin validation. Add logout, session expiry, revocation, and password-reset flows before external onboarding.

## Authorization rules

1. Resolve the session and active workspace on the server for every authenticated request.
2. Require an active membership for that workspace on every request.
3. Scope every read, update, delete, list, search, export, run, and nested lookup by workspace ID.
4. Derive workspace ownership from the authenticated session; never trust `workspaceId`, `ownerId`, `userId`, or agent ownership supplied by the browser.
5. Verify all referenced IDs belong to the same workspace before linking agents, workflows, knowledge documents, runs, MCP servers, or integrations.
6. Return 404 for cross-workspace object lookups to avoid confirming that another tenant's object exists.
7. Enforce role checks server-side. Initial roles: `owner`, `admin`, `member`, and `viewer`; document exact permissions before enabling invitations.
8. Apply rate limits to login, password reset, session creation, and expensive AI/workflow operations.
9. Record an audit actor and workspace for security-sensitive mutations without logging secrets or full sensitive payloads.

## Safe migration sequence

### Phase A — preparation (no behavior change)
- Back up the production PostgreSQL database and verify restore procedure.
- Create an isolated migration branch and staging environment.
- Inventory every route and every state collection before changing persistence.
- Add automated fixtures for two users in separate workspaces.
- Keep the existing Basic Auth gate enabled until the new login flow is fully tested.

### Phase B — schema and backfill
- Add users, workspaces, memberships, sessions, and audit tables.
- Add non-null `workspace_id` ownership to every tenant-owned record.
- Create one default workspace and one owner for the existing installation.
- Backfill every existing agent, workflow, run, knowledge document, MCP server, and nested reference into that default workspace.
- Validate row counts and foreign-key/reference integrity before switching reads.
- Keep a rollback snapshot and make migration idempotent.

### Phase C — enforce isolation
- Introduce a single authenticated-request context containing user ID, active workspace ID, and role.
- Convert repository functions to require that context explicitly.
- Remove direct unscoped collection access from route handlers.
- Enforce workspace-scoped foreign-key checks for every relationship.
- Add negative tests proving cross-workspace reads, writes, deletes, workflow execution, knowledge retrieval, and integration invocation are denied.

### Phase D — login and rollout
- Add registration/invitation, login, logout, session refresh/revocation, and account recovery.
- Run migration and security tests in staging against a production-like database copy.
- Roll out behind a disabled-by-default feature flag; preserve a break-glass owner recovery path.
- Enable only after backup restore, two-tenant isolation, CSRF, cookie, role, and session-revocation tests pass.
- Remove the shared Basic Auth gate only after the new identity layer is stable and monitored.

## Required automated acceptance tests

- User A cannot list, read, update, or delete User B's agents, workflows, runs, or knowledge.
- User A cannot execute a workflow referencing User B's agent or knowledge document.
- Cross-workspace IDs supplied in nested payloads are rejected.
- Workspace switching requires an active membership and cannot be forged by changing request JSON.
- Viewer cannot mutate; member cannot manage members; admin cannot transfer workspace ownership; only owner can perform owner-only actions.
- Expired, revoked, malformed, and rotated sessions are rejected.
- CSRF and invalid Origin requests cannot mutate state.
- Logout revokes the active session.
- Existing production data is preserved in the migrated default workspace.
- Backup restore recovers users, memberships, workspace-owned records, and their relationships.

## Release gate

Do not enable multi-user registration or call the product tenant-isolated until all required acceptance tests pass against PostgreSQL and a staging deployment. A login screen alone is not sufficient.

## Identity schema foundation (migration 001)

The first additive PostgreSQL migration is available at `migrations/001_identity_foundation.sql`. It creates the account, workspace, membership, session, invite, audit, and migration-ledger tables. It also creates `workspace_state` for per-workspace JSON state, creates `knowledge_documents` if needed, and adds a nullable `workspace_id` column with an index.

This migration intentionally:
- does not alter the current HTTP Basic Auth gate;
- does not create a user, workspace, or default owner automatically;
- does not backfill or rewrite `app_state`, agents, workflows, runs, or knowledge content;\n- does not yet switch application reads/writes from the global `app_state` row to `workspace_state`;
- does not make registration or session login available;
- leaves knowledge ownership nullable until a separately reviewed backfill.

Before applying it, take a PostgreSQL backup and verify that the backup can be restored. Apply it manually with a PostgreSQL client using the migration file, then verify the `schema_migrations` row and all expected tables/columns. Do not run it against production until the backup/restore check is complete. The application does not execute migrations automatically.

The schema foundation is not, by itself, a multi-tenant release. The reserved default workspace is created by migration 002, and the transactional one-time owner claim is implemented in the identity service and gated bootstrap handler. These steps are still not applied to production. Existing shared Basic Auth remains the only production access gate until the login UI, verified backup/restore, and full release acceptance are complete.

## Legacy data backfill (migration 002)

The additive follow-up is available at `migrations/002_legacy_workspace_backfill.sql`. It creates a reserved default workspace, copies the existing `app_state` payload into `workspace_state`, and assigns existing knowledge documents to that workspace.

This is deliberately a **copy-only** migration: it retains the original `app_state` row and does not switch application reads or writes. It does not create a login user or membership because the installation still uses a shared Basic Auth gate and no verified owner identity exists yet. The reserved workspace must be associated with a verified owner during the later account bootstrap.

The migration requires migration 001 and is protected by a transaction and migration ledger. It is not yet applied to production. Before any production application, the PostgreSQL backup and restore prerequisite must be satisfied. The current Railway backup inspection returned no manual backups and no scheduled backups. Use a separately verified logical PostgreSQL dump/restore process, or obtain explicit approval before changing the Railway plan or enabling a paid backup/PITR feature.
