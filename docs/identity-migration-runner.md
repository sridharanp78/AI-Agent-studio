# Identity migration runner

The identity migration runner applies migrations 001–003 in dependency order.
It is deliberately disabled by default.

## Environment controls

- `APP_AUTO_MIGRATE_IDENTITY=true` explicitly requests migration execution at
  server startup.
- `APP_IDENTITY_MIGRATION_BACKUP_VERIFIED=true` is a required operator
  confirmation. Set it only after a PostgreSQL backup has been created and a
  restore has been verified in an isolated database.
- If the confirmation is absent, startup fails before the runner connects to
  PostgreSQL or changes any schema objects.
- `WORKSPACE_AUTH_ENABLED` is independent. Migrations can be applied while
  the existing Basic Auth/global-state runtime remains active; setting the
  workspace-auth flag is a separate cutover step.

## Execution guarantees

- Uses a session-level PostgreSQL advisory lock so concurrent app replicas
  cannot race the migration ledger.
- Checks `schema_migrations` before each file and skips already-applied
  versions.
- Each SQL migration owns its own transaction. A failed migration rolls back
  that file; earlier completed migrations remain recorded and are skipped on
  retry.
- Verifies all three version records after execution.
- Logs only the applied migration version names; no user data or credentials.
- No migrations run unless `APP_AUTO_MIGRATE_IDENTITY=true`.

## Recommended staged sequence

1. Create a production database backup and verify restore into an isolated
   database. Do not proceed if this cannot be done.
2. In a staging environment, set the two migration variables above and leave
   `WORKSPACE_AUTH_ENABLED` unset/false. Deploy; the additive migrations run
   while the existing app continues to use Basic Auth and legacy state.
3. Verify the copied legacy workspace state and knowledge-document ownership.
4. Unset `APP_AUTO_MIGRATE_IDENTITY` and
   `APP_IDENTITY_MIGRATION_BACKUP_VERIFIED` after the migration run succeeds;
   leave `WORKSPACE_AUTH_ENABLED` false while verifying legacy app behavior.
5. Rehearse first-owner setup and sign-in in staging.
6. Only after the complete acceptance checklist passes, enable
   `WORKSPACE_AUTH_ENABLED=true` in staging. Startup verifies the migration
   ledger and required columns before loading legacy state.
7. Repeat the backup/restore and acceptance process for production before
   changing any production variables.

## Dashboard-based operation

When the backup/restore gate is cleared, use the hosting dashboard's app
service Variables settings to set the two migration flags for a single
deployment. Keep `WORKSPACE_AUTH_ENABLED` false for this migration-only
deployment. Confirm the deployment logs list the three migration versions and
the app returns to healthy status. Then remove both one-time migration flags.
The existing Basic Auth app remains active until the separate workspace-auth
cutover.

The confirmation variable is an operator attestation, not a backup mechanism.
The runner does not create backups, verify restore points, or alter Railway
backup/PITR settings.
