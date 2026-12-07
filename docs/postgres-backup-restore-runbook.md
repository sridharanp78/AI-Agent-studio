# PostgreSQL backup and restore runbook

Use this runbook before applying identity/workspace migrations to the live database. The current Railway workspace plan does not allow manual volume backups, and point-in-time recovery is not enabled. Do not treat the presence of a dump file as proof of recoverability: restore it into a separate disposable database and verify the restored records.

## Requirements

- PostgreSQL client utilities (pg_dump, pg_restore, and psql) matching the server major version (production currently runs PostgreSQL 18).
- The production database connection URI copied from the private Railway variable store into a local environment variable. Never paste it into chat, commit it, print it, or place it in a script file.
- A separate, empty disposable PostgreSQL database for the restore test.
- Encrypted storage with restricted access for the backup archive.

## Windows PowerShell

Set the connection URIs in the current PowerShell session without printing them:

~~~powershell
$env:DATABASE_URL = Read-Host "Paste production PostgreSQL URI"
$env:RESTORE_DATABASE_URL = Read-Host "Paste disposable restore database URI"
~~~

Create and validate the archive:

~~~powershell
pg_dump "$env:DATABASE_URL" --format=custom --no-owner --no-acl --file="ai-agent-studio-pre-identity.dump"
pg_restore --list "ai-agent-studio-pre-identity.dump" | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Backup archive validation failed" }
Get-FileHash "ai-agent-studio-pre-identity.dump" -Algorithm SHA256
~~~

Restore into the disposable database (never point this command at production):

~~~powershell
pg_restore --no-owner --no-acl --dbname="$env:RESTORE_DATABASE_URL" "ai-agent-studio-pre-identity.dump"
if ($LASTEXITCODE -ne 0) { throw "Restore failed" }
psql "$env:RESTORE_DATABASE_URL" -v ON_ERROR_STOP=1 -c "SELECT count(*) AS app_state_rows FROM app_state;"
psql "$env:RESTORE_DATABASE_URL" -v ON_ERROR_STOP=1 -c "SELECT count(*) AS knowledge_documents FROM knowledge_documents;"
~~~

## Bash

~~~bash
read -rsp "Production PostgreSQL URI: " DATABASE_URL; export DATABASE_URL; echo
read -rsp "Disposable restore PostgreSQL URI: " RESTORE_DATABASE_URL; export RESTORE_DATABASE_URL; echo
pg_dump "$DATABASE_URL" --format=custom --no-owner --no-acl --file=ai-agent-studio-pre-identity.dump
pg_restore --list ai-agent-studio-pre-identity.dump >/dev/null
sha256sum ai-agent-studio-pre-identity.dump
pg_restore --no-owner --no-acl --dbname="$RESTORE_DATABASE_URL" ai-agent-studio-pre-identity.dump
psql "$RESTORE_DATABASE_URL" -v ON_ERROR_STOP=1 -c "SELECT count(*) AS app_state_rows FROM app_state;"
psql "$RESTORE_DATABASE_URL" -v ON_ERROR_STOP=1 -c "SELECT count(*) AS knowledge_documents FROM knowledge_documents;"
~~~

## Acceptance checklist

- [ ] pg_dump exits successfully and creates a non-empty archive.
- [ ] pg_restore --list can read the archive.
- [ ] Restore into a separate disposable database completes without errors.
- [ ] The restored database contains the expected app_state row and knowledge-document records.
- [ ] Review the restored app_state.payload and representative knowledge metadata/chunks for completeness.
- [ ] Store the archive and checksum in encrypted, access-controlled storage.
- [ ] Record the dump timestamp, PostgreSQL client version, server version, and restore-test result.

Only after every item is checked should migrations 001 and 002 be considered for production. Apply them in order, in a controlled maintenance window, and verify the schema_migrations entries, default workspace state, and knowledge-document ownership. The application continues to read/write the original app_state row until a later, separately reviewed workspace-scoped runtime cutover.

## Operational cautions

- Do not run pg_restore against the production URI during a restore test.
- Do not send connection URIs, passwords, or dump contents to ChatGPT or store them in Git.
- A logical dump of one database does not include cluster-global roles. Preserve any separately managed roles/privileges through the approved Railway configuration process.
- If a verified disposable restore cannot be completed, stop. Do not run the production migrations.
