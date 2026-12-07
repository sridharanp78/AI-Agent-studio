const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function assertWorkspaceId(workspaceId) {
  if (typeof workspaceId !== "string" || !UUID_PATTERN.test(workspaceId)) {
    const error = new TypeError("A valid workspace ID is required");
    error.code = "INVALID_WORKSPACE_ID";
    throw error;
  }
}

function assertDocument(document) {
  if (!document || typeof document !== "object" || Array.isArray(document)) {
    throw new TypeError("A knowledge document is required");
  }
  if (typeof document.id !== "string" || !document.id.trim() || document.id.length > 200) {
    throw new TypeError("A valid knowledge document ID is required");
  }
  if (!document.metadata || typeof document.metadata !== "object" || Array.isArray(document.metadata)) {
    throw new TypeError("Knowledge metadata must be an object");
  }
  if (!Array.isArray(document.chunks)) {
    throw new TypeError("Knowledge chunks must be an array");
  }
}

function workspaceNotFound() {
  const error = new Error("Knowledge document not found");
  error.code = "KNOWLEDGE_DOCUMENT_NOT_FOUND";
  return error;
}

/**
 * Workspace-scoped persistence for knowledge documents.
 * Every lookup and mutation binds ownership in SQL; callers cannot transfer a
 * document by supplying another workspace ID in its payload.
 */
export function createWorkspaceKnowledgeRepository(pool) {
  if (!pool || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL-compatible query client is required");
  }

  return Object.freeze({
    async list(workspaceId) {
      assertWorkspaceId(workspaceId);
      const result = await pool.query(
        "SELECT id, metadata, chunks, created_at FROM knowledge_documents WHERE workspace_id = $1 ORDER BY created_at DESC",
        [workspaceId],
      );
      return result.rows;
    },

    async get(workspaceId, documentId) {
      assertWorkspaceId(workspaceId);
      if (typeof documentId !== "string" || !documentId.trim() || documentId.length > 200) {
        throw new TypeError("A valid knowledge document ID is required");
      }
      const result = await pool.query(
        "SELECT id, metadata, chunks, created_at FROM knowledge_documents WHERE id = $1 AND workspace_id = $2",
        [documentId, workspaceId],
      );
      return result.rows[0] || null;
    },

    async put(workspaceId, document) {
      assertWorkspaceId(workspaceId);
      assertDocument(document);
      const result = await pool.query(
        `INSERT INTO knowledge_documents (id, metadata, chunks, workspace_id)
         SELECT $1, $2::jsonb, $3::jsonb, workspace.id
         FROM workspaces AS workspace
         WHERE workspace.id = $4 AND workspace.status = 'active'
         ON CONFLICT (id) DO UPDATE
           SET metadata = EXCLUDED.metadata, chunks = EXCLUDED.chunks
           WHERE knowledge_documents.workspace_id = EXCLUDED.workspace_id
         RETURNING id, metadata, chunks, created_at`,
        [document.id, JSON.stringify(document.metadata), JSON.stringify(document.chunks), workspaceId],
      );
      if (!result.rowCount) {
        const workspace = await pool.query(
          "SELECT id FROM workspaces WHERE id = $1 AND status = 'active'",
          [workspaceId],
        );
        if (!workspace.rowCount) {
          const error = new Error("Workspace not found or inactive");
          error.code = "WORKSPACE_NOT_FOUND";
          throw error;
        }
        throw workspaceNotFound();
      }
      return result.rows[0];
    },

    async delete(workspaceId, documentId) {
      assertWorkspaceId(workspaceId);
      if (typeof documentId !== "string" || !documentId.trim() || documentId.length > 200) {
        throw new TypeError("A valid knowledge document ID is required");
      }
      const result = await pool.query(
        "DELETE FROM knowledge_documents WHERE id = $1 AND workspace_id = $2 RETURNING id",
        [documentId, workspaceId],
      );
      return result.rowCount > 0;
    },
  });
}
