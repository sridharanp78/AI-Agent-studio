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

The current HTTP routes still use the legacy global state path. This repository is a tested persistence primitive, not proof that the application is tenant-isolated. Wire it only after the request has resolved an active session and membership from the database, and derive the workspace ID exclusively from that server-side identity. The route migration must also scope agent knowledge assignments and retrieval queries before multi-user login is enabled.
