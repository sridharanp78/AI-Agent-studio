import { readFile } from "node:fs/promises";

const MIGRATIONS = Object.freeze([
  Object.freeze({ version: "001_identity_foundation", file: "001_identity_foundation.sql" }),
  Object.freeze({ version: "002_legacy_workspace_backfill", file: "002_legacy_workspace_backfill.sql" }),
  Object.freeze({ version: "003_version_workspace_state", file: "003_version_workspace_state.sql" }),
]);
const LOCK_KEY = "ai-agent-studio-identity-migrations";

/**
 * Apply the additive identity/workspace migrations in order.
 *
 * This is deliberately opt-in. The caller must explicitly confirm a verified
 * backup/restore and obtain a dedicated connection. A session-level advisory
 * lock prevents concurrent replicas from racing the ledger. Each SQL file
 * owns its transaction.
 */
export async function runIdentityMigrations(pool, { enabled = false, backupVerified = false } = {}) {
  if (!enabled) return { applied: [], skipped: [] };
  if (!pool || typeof pool.connect !== "function") {
    throw new TypeError("Identity migrations require a PostgreSQL pool");
  }
  if (backupVerified !== true) {
    throw new Error("Identity migrations require explicit confirmation that backup and restore were verified");
  }

  const client = await pool.connect();
  const applied = [];
  const skipped = [];
  let locked = false;

  try {
    await client.query("SELECT pg_advisory_lock(hashtext($1))", [LOCK_KEY]);
    locked = true;

    for (const migration of MIGRATIONS) {
      const ledger = await client.query("SELECT to_regclass('schema_migrations') AS ledger");
      if (ledger.rows[0]?.ledger) {
        const existing = await client.query(
          "SELECT 1 FROM schema_migrations WHERE version = $1",
          [migration.version],
        );
        if (existing.rowCount > 0) {
          skipped.push(migration.version);
          continue;
        }
      }

      const sql = await readFile(new URL("./migrations/" + migration.file, import.meta.url), "utf8");
      try {
        await client.query(sql);
      } catch (error) {
        // SQL files own their transaction; roll back an aborted file before
        // releasing the advisory lock or returning the connection to the pool.
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      }
      applied.push(migration.version);
    }

    const verified = await client.query(
      "SELECT version FROM schema_migrations WHERE version = ANY($1::text[])",
      [MIGRATIONS.map(migration => migration.version)],
    );
    const present = new Set(verified.rows.map(row => row.version));
    const missing = MIGRATIONS.filter(migration => !present.has(migration.version)).map(migration => migration.version);
    if (missing.length) {
      throw new Error("Identity migration ledger is incomplete after migration execution");
    }

    return { applied, skipped };
  } finally {
    if (locked) {
      await client.query("SELECT pg_advisory_unlock(hashtext($1))", [LOCK_KEY]).catch(() => {});
    }
    client.release();
  }
}

export const IDENTITY_MIGRATION_VERSIONS = Object.freeze(MIGRATIONS.map(migration => migration.version));
