# AI Agent Studio

A self-hosted AI agent workspace with a bright, daylight dashboard, agent builder, visual workflow editor, Playground, Knowledge Base, integrations, and a Node.js API.

## Agent and Agent Store workflow editor
Agent workflows and Agent Store templates open in the shared visual workflow editor. The editor saves the canonical node and connection graph through the workflow API; the Studio view is regenerated from that graph when needed. Workflow records are restored from the backend on application startup.

## Agent Store catalog
The industry catalog contains 20 categories, 434 industry classifications, and six generated blueprint archetypes per industry (2,604 blueprints total). It also includes six attributed Oracle Fusion workflow samples. Industry blueprints are generated lazily, and catalog search builds lightweight indexes rather than constructing every full template object at startup.

## Requirements
- Node.js 20 or newer
- PostgreSQL (optional; recommended for persistent hosted data)
- An OpenAI-compatible API key for live Playground chat; optional Google Gemini or Anthropic credentials for the corresponding Agent workflow execution paths (all optional for browsing the interface)

## Run locally
1. Clone or download this repository.
2. Copy `.env.example` to `.env`.
3. Add `OPENAI_API_KEY` for Playground chat and embeddings. For Agent workflow nodes, you may alternatively configure `GOOGLE_GEMINI_API_KEY` (or `GEMINI_API_KEY`) or `ANTHROPIC_API_KEY` as supported by the selected provider. Leave keys blank to explore the UI without live AI.
4. Run:
   ```bash
   npm start
   ```
5. Open http://localhost:3000.

Install dependencies with `npm install`. Without `DATABASE_URL`, agent/workflow records are stored in `data/db.json` (local development only). With `DATABASE_URL`, the app stores agent/workflow/run state and knowledge chunks in PostgreSQL.

## API
- `GET /api/health` — unauthenticated probes receive only basic service readiness; authenticated requests can read detailed provider and integration readiness.
- `GET /api/agents` — list saved agents.
- `POST /api/agents` — create an agent.
- `PATCH /api/agents/:id` — update an agent.
- `DELETE /api/agents/:id` — delete an agent.
- `GET /api/workflows` and `POST /api/workflows` — list/create workflows.
- `POST /api/workflows/run` — execute a workflow graph on the backend. Trigger, Agent, Condition, Switch, Transform, batched Loop Over Items, data-processing nodes, Date & Time, file conversion, and guarded HTTP Request nodes are supported. Agent nodes can use the OpenAI-compatible, Google Gemini, or Anthropic execution path when the corresponding backend credential is configured. Tool Call nodes can execute backend built-ins: `calculator`, `json_lookup`, `text_template`, and `combine`. External requests are disabled unless an explicitly configured Slack/MCP action or the guarded HTTP Request node is selected.
- `POST /api/chat` — send a message to the configured OpenAI-compatible chat completions endpoint.

Example chat body:
```json
{ "message": "Explain vector databases", "history": [], "model": "gpt-4o-mini" }
```

## Provider configuration
Playground chat (`POST /api/chat`) currently uses an OpenAI-compatible `/chat/completions` endpoint: set `OPENAI_BASE_URL` to the provider's API base URL and `OPENAI_API_KEY` to its secret key. Agent workflow execution also has native provider paths: set `GOOGLE_GEMINI_API_KEY` (or `GEMINI_API_KEY`) for Google Gemini, or `ANTHROPIC_API_KEY` for Anthropic; optional model overrides are `GOOGLE_GEMINI_MODEL` and `ANTHROPIC_MODEL`. These native Gemini/Anthropic paths apply to Agent workflow execution, not the Playground chat route. Keep all secrets in server-side environment variables; never place them in frontend code or commit the real `.env` file.

## Wait node

The Wait node supports `Wait duration` (milliseconds, seconds, or minutes) and `Wait until date` (ISO date/time or a safe `{{payload.path}}` expression). Backend waits are limited to 30 seconds per node; past dates continue immediately. Local preview passes through without sleeping, while **Run with AI backend** performs the configured delay.

## Merge node

The Merge node supports three operations:

- **Append** concatenates items from all active incoming connections in connection order.
- **Combine** pairs items by position and merges object fields. If the same field appears in multiple inputs, the later input wins. Primitive values are stored under `input1`, `input2`, and so on.
- **Choose branch** passes through one active incoming connection. Set `inputIndex` in the node's JSON parameters to a zero-based input index (default 0).

Each operation is limited to 5,000 output items. The result is available to downstream nodes as `items` in workflow context.

## Loop Over Items

Loop Over Items runs a connected loop-body subgraph in batches. Connect the Loop output to the first body node, connect the final body node back to the Loop input (the editor marks this second incoming connection as the loop-back; the backend can also infer an unlabelled cycle), and connect the Done output to the node that should run after all batches. The loop-back edge is excluded from normal DAG ordering and is used as the body completion boundary.

Set the node's JSON parameters to `{"batchSize": 1}` (default 1; maximum 500). The workflow input or upstream context must contain an `items` array, a `payload` array, `payload.items`, or `payload.data`. Each batch is processed once by the loop-body subgraph. Transform nodes map every item in a loop batch and can use `{{payload.field}}`, `{{loop.index}}`, and `{{loop.itemIndex}}`. After the final batch, the Done branch receives the processed `items` array and a `loop` summary with `iterations`, `totalItems`, and `batchSize`. Empty arrays skip the body and still activate Done. Every loop-body path must reconnect to the loop-back node, and loop-body nodes must have a single entry. Nested loops and shared body nodes are not supported yet. Use **Run with AI backend** for Loop Over Items: local preview deliberately refuses loop-back cycles rather than presenting a misleading single-pass simulation. The execution limits are 5,000 input items, 1,000 batches, and 60 seconds per Loop Over Items node; increase batchSize to process larger item sets within the batch limit.

## Workflow execution
The workflow canvas offers two run modes: a local preview (simulation only) and backend execution. Backend execution sends the current nodes, directed links, and JSON test input to `POST /api/workflows/run`. Graphs are checked for cycles and processed in dependency order. Condition nodes support `contains`, `equals`, `not_equals`, `greater_than`, `less_than`, `exists`, `starts_with`, `ends_with`, `is_empty`, `is_true`, and `is_false`; outgoing Condition links use `branch: "true"` or `branch: "false"`. Agent nodes can select a saved workspace agent and optionally override its model. Run responses include per-step status, duration, inputs, outputs, and a run ID. Execution records use the configured application persistence: PostgreSQL when `DATABASE_URL` is set, otherwise the local JSON database (which is suitable for development, not durable hosted storage).

Example request body:
```json
{
  "name": "Approval routing",
  "nodes": [
    { "id": "trigger", "type": "Trigger", "title": "New request" },
    { "id": "agent", "type": "Agent", "title": "Review request", "agentId": "YOUR_AGENT_ID" }
  ],
  "links": [{ "from": "trigger", "to": "agent" }],
  "input": { "status": "pending", "amount": 125 }
}
```

## Transform node

The Transform workflow node applies a JSON field mapping to the incoming context. Configure its mapping as a JSON object in the node parameters. Values can be literals or context expressions such as `"{{payload.customer.name}}"`; an expression used as the entire value preserves the source JSON type, while expressions embedded in a longer string are rendered as text. Nested objects and arrays are supported. Missing paths resolve to `null` for whole-value expressions and an empty string inside text templates. Mapping size, depth, and field counts are bounded, and prototype-related keys and paths are rejected.

Example mapping:

```json
{
  "customerName": "{{payload.customer.name}}",
  "amount": "{{payload.amount}}",
  "summary": "Order for {{payload.customer.name}}"
}
```

The **Edit Fields (Set)** node uses the same safe JSON mapping syntax as Transform and merges the mapped fields into the existing context. For example, `{"displayName":"{{payload.name}}","active":true}` keeps the source context and adds the two configured fields.

The **Date & Time** node supports:
- **Format date**: ISO output or locale-aware date, time, and datetime formatting.
- **Add time**: add or subtract milliseconds, seconds, minutes, hours, or days.
- **Compare dates**: compare two configured fields and return the signed millisecond difference.

All date operations validate input values and process up to 5,000 items. Locale formatting uses an explicitly configured time zone (UTC by default).

The **Convert to File** node serializes JSON or text into an in-memory file object with a sanitized filename, MIME type, byte size, and base64 content. **Extract from File** decodes that object as text or JSON data. File processing is capped at 1 MB per item; files are passed through workflow data and are not written to the server filesystem.

## Workflow data nodes

The workflow editor's built-in data nodes support bounded, in-memory item processing:

- **Filter**: evaluate each item independently using equals, not-equals, contains, starts/ends-with, numeric comparisons, existence, emptiness, and boolean checks. Empty results remain valid inputs to downstream nodes.
- **Sort**: stable ascending or descending sort by a nested field path. Parameters: `{"field":"createdAt","direction":"asc"}`.
- **Limit**: keep the first N items (0–5,000). Parameters: `{"limit":10}`.
- **Aggregate**: collect items into one result; optionally select one field. Parameters: `{"field":"status"}`.
- **Split Out**: expand an array field into separate items while retaining the parent fields. Parameters: `{"field":"items"}`.
- **Remove Duplicates**: remove structurally identical items, or deduplicate by a selected field. Parameters: `{"field":"email"}`.
- **Loop Over Items**: iterate through each input item with a bounded `maxIterations` (1–5,000), optional `batchSize` (1–1,000), and optional per-item JSON mapping. Each output item includes stable iteration/batch metadata (`loop.iteration`, `loop.batchIndex`, `loop.isFirst`, `loop.isLast`); the node also exposes `batches` and a completion summary. Parameters: `{"batchSize":25,"maxIterations":5000,"mapping":{"displayName":"{{name}}"}}`.

These nodes accept an incoming `items` array or an array in `payload`, preserve the workflow context, and cap processing at 5,000 items per node. They do not call external services.

## HTTP Request workflow node

The HTTP Request node performs one outbound HTTPS request when the server is explicitly configured with `HTTP_REQUEST_ALLOWED_HOSTS`, a comma-separated exact-hostname allowlist (for example, `api.example.com,status.example.net`). Host wildcards, IP-literal destinations, HTTP URLs, non-default ports, embedded URL credentials, redirects, and hosts resolving to private, local, reserved, or unsupported addresses are rejected. DNS is resolved before each request and the selected public address is pinned for the TLS connection to reduce DNS-rebinding risk.

Supported methods are GET, POST, PUT, PATCH, DELETE, and HEAD. Configure the URL in the node's URL/resource field, choose the method in its operation selector, and provide optional `query`, `headers`, and `body` JSON parameters. `{{payload.field}}` expressions are resolved safely in the URL, query parameters, headers, and body; exact-value expressions preserve JSON types. The response is available to downstream nodes as `httpRequest.data` in the workflow context. Request bodies are limited to 256 KB; responses are limited to 1 MB; request timeouts are 10 seconds. The adapter does not follow redirects; any 3xx response fails the node. It returns only a small safe subset of response headers. URL query strings are not echoed in execution output. Keep API credentials in secured workflow storage and do not expose execution logs to untrusted users. Local preview never sends the request.

Example parameters:

```json
{
  "url": "https://api.example.com/v1/status",
  "method": "GET",
  "headers": { "accept": "application/json" }
}
```

If the hostname is not explicitly allowlisted, the node fails closed. No production environment variable is added automatically; configure the allowlist only after reviewing the external hosts the workflow is intended to contact.

## Current scope
The dashboard, agent builder, node canvas, and playground are frontend foundations. Playground live chat uses the configured OpenAI-compatible provider; Agent workflow nodes support OpenAI-compatible, Google Gemini, or Anthropic execution when their respective backend credentials are configured. Knowledge uploads support PDF, DOCX, TXT, MD, CSV, JSON, HTML and XML. Documents are chunked and indexed with OpenAI-compatible embeddings when an API key is configured; keyword retrieval is used when embeddings are unavailable. Agent-specific knowledge is retrieved into Playground chat context. Workflow data nodes execute locally; outbound HTTP is available only through the explicitly allowlisted HTTPS HTTP Request adapter, while other integrations remain unavailable unless their dedicated adapters are configured.

## Workflow persistence and integration availability
The shared workflow editor keeps a local browser recovery copy and synchronizes saved workflow graphs to the authenticated backend after edits. Agent workflows also update the agent's `workflowData`; Agent Store workflow edits are stored with their template key. The backend API remains the durable source when PostgreSQL is configured. Railway's PostgreSQL service is the configured production persistence layer; do not rely on local JSON storage for hosted production data.

The Integrations screen reads live backend health and labels capabilities according to actual configuration:
- **MCP servers** — HTTPS allowlisted MCP discovery and tool invocation; configure `MCP_SERVERS_JSON` and `MCP_ALLOWED_HOSTS`.
- **Slack** — outgoing incoming-webhook delivery from workflow Tool Call nodes; configure `SLACK_WEBHOOK_URL`.
- **HTTP Request** — outbound HTTPS only for exact hostnames in `HTTP_REQUEST_ALLOWED_HOSTS`; requests are bounded and preview never sends them.
- **AI provider** — OpenAI-compatible Playground chat plus OpenAI-compatible, Gemini, or Anthropic Agent workflow execution; configure the matching backend-only provider credentials.
- **Knowledge retrieval** — indexed document retrieval for agents.
- **Persistent database** — PostgreSQL when `DATABASE_URL` is configured.

Google Drive, GitHub actions, Gmail, Notion, arbitrary OpenAPI actions, and inbound webhook triggers are not active adapters in this build. They are shown as planned capabilities rather than falsely reported as connected.

## Security note
The app has a deployment-level HTTP Basic Authentication gate controlled by `APP_ACCESS_USER` and `APP_ACCESS_PASSWORD` (see **App access protection** below). This is a shared app-wide access gate, not individual user accounts: it does not provide per-user roles, workspace isolation, audit identity, or fine-grained authorization. Keep the service behind HTTPS and use a long, unique password. Store provider keys and integration credentials only in the hosting provider's secret environment variables. The server deliberately does not serve `.env`, `server.js`, or the local `data/` directory as static files. Before using this as a multi-user or public SaaS product, add individual identity, workspace/tenant isolation, role-based authorization, and security review.

## App access protection
The app requires `APP_ACCESS_USER` and `APP_ACCESS_PASSWORD` before serving the UI or API. The browser will show a standard sign-in prompt. Set a long, unique password in your deployment provider's secret environment variables. Do not commit real credentials.

## Built-in workflow tools
Select a Tool call node to configure one of these server-side operations:
- **Calculator** — arithmetic only, for example `(125 * 1.18) + 10`. Arbitrary code is not evaluated.
- **JSON field lookup** — read a dot/bracket path from workflow context, for example `payload.items[0].status`.
- **Text template** — interpolate values with placeholders such as `Request status: {{payload.status}}`.
- **Combine inputs** — return the data received from connected upstream nodes.
- **Send Slack message** — post a rendered message to a Slack incoming webhook. Set `SLACK_WEBHOOK_URL` as a private backend environment variable; only HTTPS `hooks.slack.com` webhook URLs are accepted.

These tools run inside the Node.js backend. The Slack tool is a real external action and sends a message when configured. Other tools do not send email, access arbitrary URLs, or connect to MCP servers. Store `SLACK_WEBHOOK_URL` only in the backend environment; never place it in workflow JSON or frontend code.


## MCP server discovery
The Integrations and Tools & models pages can discover tools exposed by administrator-configured MCP servers. Configure these backend-only variables:
- `MCP_SERVERS_JSON` — JSON array, for example `[{"name":"Internal MCP","url":"https://mcp.example.com/mcp","tokenEnv":"INTERNAL_MCP_TOKEN","allowedTools":["read_status"]}]`.
- `MCP_ALLOWED_HOSTS` — comma-separated exact hostnames allowed to receive MCP requests, for example `mcp.example.com`.
- `INTERNAL_MCP_TOKEN` — optional bearer token referenced by `tokenEnv`; keep it in the hosting provider's secret settings.

Discovery uses HTTPS only, rejects hostnames not in the explicit allowlist, rejects private/reserved DNS results, blocks redirects, and applies a request timeout. MCP tools can be invoked from a workflow Tool call node by selecting `mcp_tool`, then entering the exact configured server name, discovered tool name, and JSON arguments. Each server must explicitly list permitted tool names in its `allowedTools` array. Argument templates such as `{{payload.query}}` are interpolated from workflow context. The backend re-discovers the tool schema, checks required fields and basic JSON types, then calls the selected tool. This is an external action: only enable trusted servers and tools, and test with non-destructive tools first. MCP tools can also be assigned to individual agents and called from the Playground. The model can select among the agent's assigned tools; the backend enforces the administrator allowlist.


## Assign MCP tools to an agent
1. Configure an MCP server in the backend using `MCP_SERVERS_JSON`, `MCP_ALLOWED_HOSTS`, and its private token environment variable.
2. Add each permitted MCP tool name to that server's `allowedTools` array.
3. Open **Agents**, edit an agent, and set **Assigned MCP tools (JSON)**. Example:
   ```json
   [{"server":"Example MCP","tool":"read_status"}]
   ```
4. Save the agent and select it in **Playground**. Ask a question that requires the tool.

The model can choose among only the tools assigned to that agent. The backend validates the server allowlist again, re-discovers the selected tool schema, checks arguments, and invokes it. Tool activity appears below the assistant response and in the run records. Tool calls are external side effects; grant only the minimum required tools and use read-only tools first. This feature requires the authenticated Node.js backend and an OpenAI-compatible model that supports function/tool calling. The static frontend preview cannot execute tools.


## Knowledge base and retrieval
- `GET /api/knowledge` lists uploaded document metadata.
- `POST /api/knowledge` accepts `{ "name": "guide.pdf", "mimeType": "application/pdf", "contentBase64": "..." }` (5 MB per file).
- `DELETE /api/knowledge/:id` removes a document and detaches it from agents.
- Agent create/update accepts `knowledgeIds: ["document-id"]`.
- Chat retrieves up to five relevant chunks from the selected agent's assigned documents. Configure `OPENAI_API_KEY`; embeddings use `text-embedding-3-small` by default and can be changed with `OPENAI_EMBEDDING_MODEL`. Embedding requests are batched in groups of 64. If no key is configured, retrieval falls back to keyword matching. Embedding API usage may incur provider charges.


## PostgreSQL storage
Set `DATABASE_URL` on the backend service to enable PostgreSQL persistence. On first startup, the app creates `app_state` and `knowledge_documents` tables and migrates existing `data/db.json` state and knowledge chunks if present. Agent, workflow, run and knowledge metadata is stored in PostgreSQL; knowledge chunks and embeddings are stored in a separate table. When `DATABASE_URL` is absent, the app falls back to local JSON files, which are ephemeral on hosted free services. Optional settings: `PGSSLMODE=require` for TLS-required database providers and `PG_POOL_MAX=5` to tune the connection pool.

## Deploy on Railway
The production app is hosted on Railway. Connect this repository to the existing app service and deploy the `main` branch. Configure `APP_ACCESS_USER` and `APP_ACCESS_PASSWORD` as private service variables; set `DATABASE_URL` to the PostgreSQL service's private connection URL. Add `OPENAI_API_KEY` (and optional `OPENAI_BASE_URL`) only when enabling live model calls. Configure optional integrations using their backend-only environment variables. Do not place secrets in source files, workflow JSON, or frontend code.

The service listens on Railway's injected `PORT` (production target port 8080) and uses `/api/health` as its health-check path. The startup command runs `node --check server.js` and `node scripts/check-inline-js.mjs` before starting the server.

## Deployment verification and recovery
After each push to `main`, verify all three stages independently:
1. GitHub Actions for the exact commit finishes successfully, including the Node test suite, Chromium browser smoke tests, and inline-script validation.
2. Railway's latest production deployment reports the same commit SHA and a successful health check at `/api/health`.
3. The Railway production environment reports the app and PostgreSQL services online with no active failures or pending deployment work.

A successful build alone is not sufficient. If a commit does not deploy, confirm the Railway service is connected to this repository and the `main` branch, then inspect the build and deploy logs before retrying. Avoid repeated manual redeploys while an automatic deployment is already running.

## Oracle Fusion Agent Store collection

The Agent Store includes a curated set of adapted workflow blueprints sourced from Oracle's [Fusion AI Agent Studio sample repository](https://github.com/oracle/fusion-ai-studio/tree/release-26D) (`release-26D`):

- Finance: Ledger Context Switch and Ledger Close Orchestrator
- Supply Chain: Inventory Valuation Advisor
- Procurement: Purchase Order Status Insights and Purchase Agreement Status Insights
- Human Resources: Team Compensation Summary

The catalog is stored in `oracle-fusion-agent-store.js` and rendered inside the existing Agent Store. Each entry preserves Oracle node payloads, source workflow references, graph connections, and attribution. Users can import a sample into the shared workflow editor or create an Agent draft with the workflow attached.

Oracle Business Object and Oracle Workflow nodes are represented explicitly in the editor. Local workflow previews simulate these external calls; they do not connect to an Oracle Fusion tenant. Configure an authorized Oracle Fusion environment, business objects, and credentials before production execution.

Adapted samples retain attribution to Oracle and are distributed under the [Universal Permissive License (UPL) 1.0](https://oss.oracle.com/licenses/upl/). See the source repository for the original workflow files and product-specific requirements.
