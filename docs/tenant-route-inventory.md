# Tenant isolation route inventory

This inventory maps the current HTTP surface to the data that must be workspace-scoped before individual accounts can safely use the application. It reflects the server handlers in server.js; re-check it whenever routes are added.

## Current persistence model

- `app_state` is one global PostgreSQL row containing the shared agents, workflows, runs, and MCP server configuration.
- `knowledge_documents` stores document metadata and chunks separately.
- The legacy file-backed mode stores a single JSON document.
- Environment variables such as provider API keys and project-wide integration credentials are deployment-level secrets, not user-owned workspace data.
- The shared Basic Auth gate is deployment-wide and does not identify an individual user or workspace.

The identity migrations add users, workspaces, memberships, sessions, audit events, `workspace_state`, and nullable knowledge-document ownership. The workspace repository and AsyncLocalStorage request context are now present, but the live request handlers still start from the shared default state.

## Route-to-data matrix

| Route | Methods | Data read/written | Isolation requirement |
|---|---|---|---|
| `/api/health` | GET | Provider readiness and storage status | Keep unauthenticated response minimal; detailed diagnostics require an authenticated admin/operator context |
| `/api/mcp/servers` | GET, POST | Workspace MCP server entries plus deployment-configured servers | Workspace entries must be scoped; deployment-configured servers must be explicitly marked global and never expose token values |
| `/api/mcp/servers/:id` | DELETE | Workspace MCP server entries | Delete only an entry in the active workspace; environment-configured entries cannot be removed by a workspace member |
| `/api/knowledge` | GET, POST | `knowledge_documents`, request-local knowledge collection | Query/insert only rows with the verified workspace ID |
| `/api/knowledge/:id` | DELETE | Knowledge document and agent knowledge assignments | Delete only within the active workspace and update only that workspace's agent references |
| `/api/agents` | GET, POST | `agents` | Read/write only the active workspace state |
| `/api/agents/:id` | PATCH, DELETE | Agent record, knowledge assignments, linked workflow metadata | Verify agent and every referenced knowledge/workflow ID belong to the same workspace |
| `/api/workflows` | GET, POST | `workflows` | Read/write only the active workspace state |
| `/api/workflows/:id` | GET, PUT, PATCH, DELETE | Workflow graph, agent association, workflow metadata | Verify the workflow and referenced agent are in the active workspace; reject cross-workspace references |
| `/api/workflows/run` | POST | Workflow graph, agents, MCP tools, knowledge, run history | Resolve every object from the active workspace before execution; record run in that workspace |
| `/api/chat` | POST | Agent context, knowledge retrieval, MCP tools, run history | Resolve agent, knowledge, and tool configuration from the active workspace; never trust IDs supplied by the browser |

Static SPA routes also require a verified session once identity login is enabled. The login page and minimal health endpoint are the only intended unauthenticated surfaces.

## Required server request sequence

1. Parse the session cookie and resolve the session with a database join to the user, active workspace, and active membership.
2. Put the verified identity and workspace ID into AsyncLocalStorage. Ignore workspace IDs supplied by request JSON, query parameters, or custom headers.
3. Load the workspace's `workspace_state` payload and knowledge rows with `WHERE workspace_id = $verifiedWorkspaceId`.
4. Execute the route using only request-local state.
5. Persist state to that same workspace. Knowledge inserts/deletes must include the verified workspace ID in their SQL predicates.
6. Validate every nested reference against the same request-local state before mutation or execution.
7. Enforce the membership role for every write and administrative operation.
8. Return 404 for unknown or cross-workspace object IDs.

## Global versus tenant-owned data

Tenant-owned:
- agents, workflows, run history, workspace MCP configuration;
- knowledge documents and their chunks;
- agent-to-knowledge assignments, workflow-to-agent links, workflow run inputs/outputs;
- any future integrations, secrets, files, templates customized by a workspace, and usage records.

Deployment-global:
- provider API keys configured by the operator;
- deployment-wide OAuth app credentials and infrastructure settings;
- shared Basic Auth credentials while the legacy gate remains enabled.

A future workspace-level secret store must encrypt secrets at rest, restrict reads to server-side adapters, and never return raw values to the browser.

## Acceptance matrix

Before enabling multi-user login, automated PostgreSQL tests must prove:
- Workspace A cannot list/read/update/delete Workspace B's agents, workflows, knowledge, MCP entries, or runs.
- Workspace A cannot execute a workflow referencing Workspace B's agent or knowledge.
- A forged workspace ID in JSON, query parameters, or headers never changes the workspace derived from the session.
- Knowledge document reads, writes, and deletes always include workspace ownership.
- A viewer cannot mutate; a member cannot manage memberships; only the owner can perform owner-only operations.
- Concurrent requests for two workspaces do not share a mutable state object.
- Session expiry, revocation, disabled users, suspended workspaces, and removed memberships block access.
- The legacy default workspace's copied state remains intact until the cutover is verified.
