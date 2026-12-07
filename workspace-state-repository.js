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

  return Object.freeze({
    async get(workspaceId) {
      assertWorkspaceId(workspaceId);
      const result = await pool.query(
        `SELECT COALESCE(state.payload, '{}'::jsonb) AS payload
         FROM workspaces AS workspace
         LEFT JOIN workspace_state AS state
           ON state.workspace_id = workspace.id
         WHERE workspace.id = $1 AND workspace.status = 'active'`,
        [workspaceId],
      );
      if (!result.rowCount) throw workspaceNotFound();
      return result.rows[0].payload;
    },

    async save(workspaceId, payload) {
      assertWorkspaceId(workspaceId);
      assertPayload(payload);
      const result = await pool.query(
        `INSERT INTO workspace_state (workspace_id, payload, updated_at)
         SELECT id, $2::jsonb, now()
         FROM workspaces
         WHERE id = $1 AND status = 'active'
         ON CONFLICT (workspace_id)
         DO UPDATE SET payload = EXCLUDED.payload, updated_at = now()
         RETURNING payload`,
        [workspaceId, JSON.stringify(payload)],
      );
      if (!result.rowCount) throw workspaceNotFound();
      return result.rows[0].payload;
    },
  });
}
