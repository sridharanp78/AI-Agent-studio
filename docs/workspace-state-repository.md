# Workspace state repository

The module at `workspace-state-repository.js` provides explicit PostgreSQL reads and writes for one workspace's JSON state.

## Contract

- `createWorkspaceStateRepository(pool)` accepts a PostgreSQL-compatible client/pool.
- `get(workspaceId)` returns that active workspace's JSON object, or an empty object when it has no state row.
- `save(workspaceId, payload)` inserts or updates only the selected active workspace's row.
- Invalid UUIDs and non-object payloads are rejected before SQL is executed.
- Missing or inactive workspaces are rejected with `WORKSPACE_NOT_FOUND`.
- Each SQL statement binds values as parameters; the workspace ID is never interpolated into SQL.

## Security boundary

The module does not authenticate users and does not decide whether a user belongs to a workspace. Callers must derive the workspace ID from a verified server-side session and active membership. Never pass a workspace ID supplied by request JSON, query parameters, or headers.

This repository is not yet connected to the production request handlers. The live application continues using the existing shared `app_state` store and Basic Auth gate. Do not enable multi-user access until session authentication, membership authorization, and workspace scoping of all related objects and routes are implemented and tested.

The PostgreSQL integration test creates two workspaces and verifies state isolation, rejects suspended workspaces, and confirms repeated backfill does not overwrite workspace changes or alter the original `app_state` row.
