const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function assertWorkspaceId(workspaceId) {
  if (typeof workspaceId !== "string" || !UUID_PATTERN.test(workspaceId)) {
    const error = new TypeError("A valid workspace ID is required");
    error.code = "INVALID_WORKSPACE_ID";
    throw error;
  }
}

function assertPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    const error = new TypeError("Workspace state must be a JSON object");
    error.code = "INVALID_WORKSPACE_STATE";
    throw error;
  }
  if (Object.getPrototypeOf(payload) !== Object.prototype && Object.getPrototypeOf(payload) !== null) {
    const error = new TypeError("Workspace state must be a plain JSON object");
    error.code = "INVALID_WORKSPACE_STATE";
    throw error;
  }
}

function workspaceNotFound() {
  const error = new Error("Workspace not found or inactive");
  error.code = "WORKSPACE_NOT_FOUND";
  return error;
}

function workspaceStateConflict() {
  const error = new Error("Workspace state changed since it was loaded; reload and retry the update");
  error.code = "WORKSPACE_STATE_CONFLICT";
  return error;
}

/**
 * Create a repository for state rows scoped to a workspace.
 *
 * IMPORTANT: workspaceId must come from a verified server-side session and
 * active membership, never from request JSON, query parameters, or headers.
 * This repository is intentionally not wired into the current Basic Auth
 * runtime until the full identity/session layer is implemented.
 */
export function createWorkspaceStateRepository(pool) {
  if (!pool || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL-compatible query client is required");
  }

  async function readVersioned(workspaceId) {
    assertWorkspaceId(workspaceId);
    const result = await pool.query(
      `SELECT COALESCE(state.payload, '{}'::jsonb) AS payload,
              COALESCE(state.version, 0)::bigint AS version
       FROM workspaces AS workspace
       LEFT JOIN workspace_state AS state
         ON state.workspace_id = workspace.id
       WHERE workspace.id = $1 AND workspace.status = 'active'`,
      [workspaceId],
    );
    if (!result.rowCount) throw workspaceNotFound();
    return { payload: result.rows[0].payload, version: Number(result.rows[0].version) };
  }

  return Object.freeze({
    getVersioned: readVersioned,

    async get(workspaceId) {
      return (await readVersioned(workspaceId)).payload;
    },

    async saveVersioned(workspaceId, payload, expectedVersion) {
      assertWorkspaceId(workspaceId);
      assertPayload(payload);
      if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
        const error = new TypeError("A valid expected workspace state version is required");
        error.code = "INVALID_WORKSPACE_STATE_VERSION";
        throw error;
      }

      let result;
      if (expectedVersion === 0) {
        result = await pool.query(
          `INSERT INTO workspace_state (workspace_id, payload, version, updated_at)
           SELECT id, $2::jsonb, 1, now()
           FROM workspaces
           WHERE id = $1 AND status = 'active'
           ON CONFLICT (workspace_id) DO NOTHING
           RETURNING payload, version`,
          [workspaceId, JSON.stringify(payload)],
        );
      } else {
        result = await pool.query(
          `UPDATE workspace_state AS state
           SET payload = $2::jsonb, version = state.version + 1, updated_at = now()
           FROM workspaces AS workspace
           WHERE state.workspace_id = $1
             AND workspace.id = state.workspace_id
             AND workspace.status = 'active'
             AND state.version = $3
           RETURNING state.payload, state.version`,
          [workspaceId, JSON.stringify(payload), expectedVersion],
        );
      }
      if (result.rowCount) {
        return { payload: result.rows[0].payload, version: Number(result.rows[0].version) };
      }
      const workspace = await pool.query(
        "SELECT id FROM workspaces WHERE id = $1 AND status = 'active'",
        [workspaceId],
      );
      if (!workspace.rowCount) throw workspaceNotFound();
      throw workspaceStateConflict();
    },

    async save(workspaceId, payload) {
      assertWorkspaceId(workspaceId);
      assertPayload(payload);
      const result = await pool.query(
        `INSERT INTO workspace_state (workspace_id, payload, version, updated_at)
         SELECT id, $2::jsonb, 1, now()
         FROM workspaces
         WHERE id = $1 AND status = 'active'
         ON CONFLICT (workspace_id)
         DO UPDATE SET payload = EXCLUDED.payload,
                       version = workspace_state.version + 1,
                       updated_at = now()
         RETURNING payload`,
        [workspaceId, JSON.stringify(payload)],
      );
      if (!result.rowCount) throw workspaceNotFound();
      return result.rows[0].payload;
    },
  });
}
