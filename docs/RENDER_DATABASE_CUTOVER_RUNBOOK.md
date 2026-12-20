# Render Postgres cutover and recovery runbook

This runbook is intentionally separate from deployment. Do not set `DATABASE_URL`, approve the Render Blueprint sync, or run identity migrations until the backup has been exported and restored successfully.

## Current architecture facts

- The Render web service uses a local JSON file at `DATA_DIR/db.json` when `DATABASE_URL` is absent.
- Render Free web services have an ephemeral filesystem. Local file changes are lost on redeploy, restart, or spin-down.
- With `DATABASE_URL` configured, `server.js` creates `app_state` and `knowledge_documents` if needed. If `app_state` has no row, it imports state from the service's local JSON file. This is not a safe production migration source unless that file has been independently preserved and checked.
- Identity migrations are opt-in and require `APP_IDENTITY_MIGRATION_BACKUP_VERIFIED=true`; do not set this flag until the backup restore has actually been tested.
- The current web service and database are in the same Render region. A Free web service can initiate private-network connections to a same-region Render datastore; the database does not need a public IP allowlist entry for this app-to-database path.

## Phase 1 — inspect and export the existing database

1. Open the Render Dashboard and verify the database resource ID and status.
2. Obtain its **external** connection details from the database's Connect page. Do not paste the connection string into GitHub, chat, logs, or a committed file.
3. Use a trusted workstation with PostgreSQL client tools installed. If Render's database IP allowlist blocks the workstation, add only the workstation's current public IP temporarily through the Dashboard, then remove it immediately after the export. Do not open the database to all IPs.
4. Confirm the PostgreSQL client tools are version 18 or newer (the source database is PostgreSQL 18), then enter the connection URI at a prompt so it is not embedded in the command history:

   ```powershell
   pg_dump --version
   pg_restore --version
   ```

   ```powershell
   $env:PGDATABASE = Read-Host -Prompt "Paste the external connection URI"
   try {
     if ([string]::IsNullOrWhiteSpace($env:PGDATABASE)) { throw "A connection URI is required." }
     pg_dump --format=custom --no-owner --no-acl --file="$PWD\ai-agent-studio-pre-cutover.dump" --dbname="$env:PGDATABASE"
     if ($LASTEXITCODE -ne 0) { throw "pg_dump failed with exit code $LASTEXITCODE." }
   } finally {
     Remove-Item Env:PGDATABASE -ErrorAction SilentlyContinue
   }
   ```

   The URI is not stored in command history, but the typed value is visible in the terminal while entering it. It is temporarily held in this PowerShell process environment and removed immediately after the command. For stricter secret handling or recorded terminals, use a protected PostgreSQL service file. Protect the resulting dump as sensitive data.

5. Verify the archive can be read by PostgreSQL's restore tool before considering it a valid export:

   ```powershell
   pg_restore --list .\ai-agent-studio-pre-cutover.dump
   if ($LASTEXITCODE -ne 0) { throw "The dump archive catalog could not be read." }
   ```

   This checks the archive catalog only; it does not replace a full restore test.

6. Confirm the file exists and is non-empty; record its SHA-256 hash:

   ```powershell
   Get-Item .\ai-agent-studio-pre-cutover.dump
   Get-FileHash .\ai-agent-studio-pre-cutover.dump -Algorithm SHA256
   ```

7. Store the dump in durable, access-controlled storage outside the Render service filesystem and outside this Git repository.

## Phase 2 — restore-test before any cutover

1. Prefer a local, isolated PostgreSQL 18 instance for the restore test to avoid creating a second Render Free database (Render allows only one active Free Postgres per workspace). A separate paid/test database is also acceptable if its cost is approved. Do not restore over the source database.
2. Restore the dump into that test database:

   ```powershell
   $env:PGDATABASE = Read-Host -Prompt "Paste the test database connection URI"
   try {
     if ([string]::IsNullOrWhiteSpace($env:PGDATABASE)) { throw "A connection URI is required." }
     pg_restore --no-owner --no-acl --exit-on-error --dbname="$env:PGDATABASE" .\ai-agent-studio-pre-cutover.dump
     if ($LASTEXITCODE -ne 0) { throw "pg_restore failed with exit code $LASTEXITCODE." }
   } finally {
     Remove-Item Env:PGDATABASE -ErrorAction SilentlyContinue
   }
   ```

3. Verify restored schemas, tables, row counts, and application-specific state against the source. At minimum inspect `app_state`, `knowledge_documents`, and any other non-system tables. Confirm JSON payloads and document chunks are present. Capture the successful restore exit code and compare key row counts; do not include sensitive payloads in the verification record.
4. Run application-level read-only checks against the restored copy. Do not point the production service at the test database.
5. Record the dump hash, restore timestamp, test database identifier, and verification outcome without recording passwords or connection strings.

## Phase 3 — production cutover (only after verified recovery)

1. Confirm the database's expiry/upgrade decision and ensure the production database will remain accessible.
2. Review the Render Blueprint plan again. It must adopt the existing service/database and must not create duplicates or alter unrelated settings.
3. Confirm the latest live app commit and the intended frontend/API compatibility.
4. Only after explicit approval, apply the Blueprint plan to set the internal `DATABASE_URL` and health check.
5. Before enabling any identity migration, confirm the production backup is current and independently restore-tested. Keep `WORKSPACE_AUTH_ENABLED` disabled until owner bootstrap, frontend login, workspace isolation, and acceptance testing are complete.
6. Run smoke tests: `/api/health`, agents, workflows, knowledge documents, MCP configuration, and persistence across a service restart.
7. Retain the pre-cutover dump until the new deployment and restore path have been accepted.

## Stop conditions

Stop without deploying if any of the following is true:

- The source database cannot be inspected or exported.
- The dump is empty, corrupt, or cannot be restored.
- Existing `app_state` or knowledge rows are not accounted for.
- The free database expiry/retention decision is unresolved.
- The Blueprint plan proposes unexpected resource replacement, deletion, or environment changes.
- Application smoke tests or data parity checks fail.

Never use `0.0.0.0/0` for a temporary allowlist rule. Never put database credentials in source control, screenshots, logs, or chat.
