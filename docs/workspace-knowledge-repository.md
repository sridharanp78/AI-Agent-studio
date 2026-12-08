# Workspace-scoped knowledge repository

The module `workspace-knowledge-repository.js` provides tenant-bound list, read, upsert, and delete operations for `knowledge_documents`.

## Safety properties

- Every operation requires a syntactically valid workspace UUID.
- List and read operations include `workspace_id` in their SQL predicates.
- Inserts select only an active workspace from the database.
- Upsert cannot move a document from one workspace to another. An ID collision owned by another workspace is treated as not found.
- Delete includes both the document ID and workspace ID.
- The repository never accepts ownership from document metadata or chunks.

## Integration requirement

The server's workspace-aware knowledge persistence helper now delegates to this repository, preventing an existing document ID from being reassigned to another workspace. This does not make the application tenant-isolated: the HTTP server still uses the legacy global request state until authenticated workspace sessions are wired into every route. Resolve an active session and membership before any workspace operation, derive the workspace ID exclusively from that server-side identity, and scope agent knowledge assignments and retrieval queries before multi-user login is enabled.
