import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";
import pg from "pg";
import {
  claimLegacyWorkspace,
  createOwnerAccount,
} from "../identity-service.js";
import { createWorkspaceStateRepository } from "../workspace-state-repository.js";
import { createWorkspaceKnowledgeRepository } from "../workspace-knowledge-repository.js";
import { runIdentityMigrations, IDENTITY_MIGRATION_VERSIONS } from "../identity-migration-runner.js";

const { Client, Pool } = pg;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const connectionString = process.env.TEST_DATABASE_URL;

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.listen(0, "127.0.0.1", error => error ? reject(error) : resolve()));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function waitForHealth(baseUrl, child, getOutput) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error("Workspace-auth test server exited early: " + getOutput());
    try {
      const response = await fetch(baseUrl + "/api/health");
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error("Workspace-auth test server did not become ready: " + getOutput());
}

test("HTTP workspace sessions isolate agents, workflows, knowledge, MCP tools, chat and workflow execution in PostgreSQL", {
  skip: !connectionString && "TEST_DATABASE_URL is not configured",
}, async () => {
  const schema = "workspace_http_it_" + randomUUID().replaceAll("-", "");
  const admin = new Client({ connectionString });
  await admin.connect();
  await admin.query(`CREATE SCHEMA "${schema}"`);
  await admin.end();

  const pool = new Pool({ connectionString, options: `-c search_path=${schema}` });
  let child;
  let dataDir;
  let output = "";
  try {
    const migrationResults = await Promise.all([
      runIdentityMigrations(pool, { enabled: true, backupVerified: true }),
      runIdentityMigrations(pool, { enabled: true, backupVerified: true }),
    ]);
    assert.equal(migrationResults.reduce((total, result) => total + result.applied.length, 0), IDENTITY_MIGRATION_VERSIONS.length);
    assert.equal(migrationResults.reduce((total, result) => total + result.skipped.length, 0), IDENTITY_MIGRATION_VERSIONS.length);

    const password = "Two workspace test password 2026!";
    const ownerA = await claimLegacyWorkspace(pool, {
      email: "workspace-a-owner@example.test",
      password,
    });
    const ownerB = await createOwnerAccount(pool, {
      email: "workspace-b-owner@example.test",
      password,
      workspaceName: "Workspace B",
    });
    const ownerC = await createOwnerAccount(pool, {
      email: "workspace-c-owner@example.test",
      password,
      workspaceName: "Workspace C",
    });
    await pool.query(
      "INSERT INTO workspace_memberships (user_id, workspace_id, role, status) VALUES ($1, $2, 'member', 'active')",
      [ownerA.userId, ownerC.workspaceId],
    );

    const stateRepository = createWorkspaceStateRepository(pool);
    const knowledgeRepository = createWorkspaceKnowledgeRepository(pool);
    const stateA = {
      agents: [{ id: "agent-a", name: "Workspace A agent", instructions: "A only", knowledgeIds: [], mcpTools: [] }],
      workflows: [{ id: "workflow-a", name: "Workspace A workflow", kind: "agent", agentId: "agent-a", nodes: [], links: [], data: null }],
      runs: [],
      mcpServers: [{ id: "mcp-a", name: "workspace-a-mcp", url: "https://mcp-a.example.test", allowedTools: ["lookup_a"] }],
    };
    const stateB = {
      agents: [{ id: "agent-b", name: "Workspace B agent", instructions: "B only", knowledgeIds: [], mcpTools: [] }],
      workflows: [{ id: "workflow-b", name: "Workspace B workflow", kind: "agent", agentId: "agent-b", nodes: [], links: [], data: null }],
      runs: [],
      mcpServers: [{ id: "mcp-b", name: "workspace-b-mcp", url: "https://mcp-b.example.test", allowedTools: ["lookup_b"] }],
    };

    for (const [workspaceId, state] of [[ownerA.workspaceId, stateA], [ownerB.workspaceId, stateB]]) {
      const current = await stateRepository.getVersioned(workspaceId);
      await stateRepository.saveVersioned(workspaceId, state, current.version);
    }
    await knowledgeRepository.put(ownerA.workspaceId, {
      id: "doc-a",
      metadata: { name: "Workspace A private document", mimeType: "text/plain", chunkCount: 1 },
      chunks: [{ index: 0, text: "private A knowledge" }],
    });
    await knowledgeRepository.put(ownerB.workspaceId, {
      id: "doc-b",
      metadata: { name: "Workspace B private document", mimeType: "text/plain", chunkCount: 1 },
      chunks: [{ index: 0, text: "private B knowledge" }],
    });

    const port = await freePort();
    const baseUrl = "http://127.0.0.1:" + port;
    const username = "workspace-http-test";
    const basicPassword = "workspace-http-test-password";
    const basicAuth = "Basic " + Buffer.from(username + ":" + basicPassword).toString("base64");
    dataDir = await mkdtemp(path.join(tmpdir(), "ai-agent-studio-workspace-http-"));
    const databaseUrl = new URL(connectionString);
    databaseUrl.searchParams.set("options", `-c search_path=${schema}`);
    const env = {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      DATA_DIR: dataDir,
      DATABASE_URL: databaseUrl.toString(),
      NODE_ENV: "test",
      APP_ACCESS_USER: username,
      APP_ACCESS_PASSWORD: basicPassword,
      APP_ALLOWED_ORIGINS: baseUrl,
      WORKSPACE_AUTH_ENABLED: "true",
      APP_OWNER_BOOTSTRAP_TOKEN: "postgres-owner-bootstrap-test-token-2026-unique",
      MCP_ALLOWED_HOSTS: "mcp-a.example.test,mcp-b.example.test",
    };
    delete env.OPENAI_API_KEY;
    delete env.OPENAI_BASE_URL;
    delete env.MCP_SERVERS_JSON;

    child = spawn(process.execPath, ["server.js"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", chunk => { output += chunk.toString(); });
    child.stderr.on("data", chunk => { output += chunk.toString(); });
    await waitForHealth(baseUrl, child, () => output);

    let tokenA = "";
    let tokenB = "";
    async function authRequest(route, body) {
      return fetch(baseUrl + route, {
        method: "POST",
        headers: {
          authorization: basicAuth,
          origin: baseUrl,
          "sec-fetch-site": "same-origin",
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      });
    }
    function tokenFrom(response) {
      const cookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
      const cookie = cookies[0] || response.headers.get("set-cookie") || "";
      const match = cookie.match(/ai_agent_studio_session=([^;]+)/);
      assert.ok(match, "successful authentication must issue an HttpOnly session cookie");
      return match[1];
    }
    async function request(route, { token = tokenA, method = "GET", body, auth = true, origin = baseUrl } = {}) {
      const headers = {};
      if (auth) headers.authorization = basicAuth;
      if (token) headers.cookie = "ai_agent_studio_session=" + token;
      if (body !== undefined) headers["content-type"] = "application/json";
      if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
        if (origin) headers.origin = origin;
        headers["sec-fetch-site"] = origin === baseUrl ? "same-origin" : "cross-site";
      }
      return fetch(baseUrl + route, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    }

    const ownerASelection = await authRequest("/api/auth/login", {
      email: "workspace-a-owner@example.test",
      password,
    });
    assert.equal(ownerASelection.status, 200);
    const ownerASelectionBody = await ownerASelection.json();
    assert.equal(ownerASelectionBody.requiresWorkspaceSelection, true);
    assert.deepEqual(
      ownerASelectionBody.workspaces.map(workspace => workspace.workspace_id).sort(),
      [ownerA.workspaceId, ownerC.workspaceId].sort(),
      "workspace selection exposes only active memberships for the authenticated account",
    );
    assert.equal(ownerASelection.headers.get("set-cookie"), null, "no session is issued before workspace selection");

    const ownerALogin = await authRequest("/api/auth/login", {
      email: "workspace-a-owner@example.test",
      password,
      workspaceId: ownerA.workspaceId,
    });
    assert.equal(ownerALogin.status, 200);
    tokenA = tokenFrom(ownerALogin);

    const ownerBLogin = await authRequest("/api/auth/login", {
      email: "workspace-b-owner@example.test",
      password,
    });
    assert.equal(ownerBLogin.status, 200);
    tokenB = tokenFrom(ownerBLogin);

    const bootstrapStatus = await request("/api/auth/bootstrap/status");
    assert.equal(bootstrapStatus.status, 200);
    assert.deepEqual(await bootstrapStatus.json(), { available: false }, "a claimed legacy workspace must not offer first-owner setup");

    const basicGate = await request("/api/auth/session", { token: tokenA, auth: false });
    assert.equal(basicGate.status, 401, "deployment Basic Auth remains outside the session router");
    assert.match(basicGate.headers.get("www-authenticate") || "", /Basic/);

    const noSession = await request("/api/agents", { token: "" });
    assert.equal(noSession.status, 401, "Basic Auth alone cannot access a workspace API");

    const csrf = await request("/api/agents", {
      method: "POST",
      origin: "https://attacker.example.test",
      body: { name: "CSRF attempt" },
    });
    assert.equal(csrf.status, 403, "cross-origin mutations are rejected before workspace handlers");

    const agentsA = await request("/api/agents");
    assert.equal(agentsA.status, 200);
    assert.deepEqual((await agentsA.json()).agents.map(agent => agent.id), ["agent-a"]);

    const agentsB = await request("/api/agents", { token: tokenB });
    assert.equal(agentsB.status, 200);
    assert.deepEqual((await agentsB.json()).agents.map(agent => agent.id), ["agent-b"]);

    const agentBMutation = await request("/api/agents/agent-b", {
      method: "PATCH",
      body: { name: "Attempted takeover" },
    });
    assert.equal(agentBMutation.status, 404, "workspace A cannot update workspace B's agent");

    const workflowsA = await request("/api/workflows");
    assert.deepEqual((await workflowsA.json()).workflows.map(workflow => workflow.id), ["workflow-a"]);
    assert.equal((await request("/api/workflows/workflow-b")).status, 404);
    assert.equal((await request("/api/workflows/workflow-b", {
      method: "PUT",
      body: { name: "Attempted takeover" },
    })).status, 404);
    assert.equal((await request("/api/workflows/workflow-b", { method: "DELETE" })).status, 404);

    const knowledgeA = await request("/api/knowledge");
    const documentsA = (await knowledgeA.json()).documents;
    assert.deepEqual(documentsA.map(document => document.id), ["doc-a"]);
    assert.equal((await request("/api/knowledge/doc-b", { method: "DELETE" })).status, 404);

    const invalidKnowledgeAssignment = await request("/api/agents", {
      method: "POST",
      body: { name: "Foreign knowledge", knowledgeIds: ["doc-b"] },
    });
    assert.equal(invalidKnowledgeAssignment.status, 400);

    const invalidMcpAssignment = await request("/api/agents", {
      method: "POST",
      body: { name: "Foreign MCP", mcpTools: [{ server: "workspace-b-mcp", tool: "lookup_b" }] },
    });
    assert.equal(invalidMcpAssignment.status, 400);

    const invalidWorkflowAgent = await request("/api/workflows", {
      method: "POST",
      body: { name: "Foreign linked agent", kind: "agent", agentId: "agent-b" },
    });
    assert.equal(invalidWorkflowAgent.status, 400);

    const invalidWorkflowRun = await request("/api/workflows/run", {
      method: "POST",
      body: { nodes: [{ id: "foreign-agent", type: "Agent", agentId: "agent-b" }], links: [] },
    });
    assert.equal(invalidWorkflowRun.status, 400);

    const invalidChatAgent = await request("/api/chat", {
      method: "POST",
      body: { message: "Read the private agent", agentId: "agent-b" },
    });
    assert.equal(invalidChatAgent.status, 404);

    const workflowsAAfter = await request("/api/workflows");
    assert.deepEqual((await workflowsAAfter.json()).workflows.map(workflow => workflow.id), ["workflow-a"]);
    const agentsAAfter = await request("/api/agents");
    assert.deepEqual((await agentsAAfter.json()).agents.map(agent => agent.id), ["agent-a"]);

    assert.equal((await request("/api/workflows/workflow-a", { token: tokenB })).status, 404);
    assert.equal((await request("/api/agents/agent-a", {
      method: "PATCH",
      token: tokenB,
      body: { name: "Reverse takeover" },
    })).status, 404);
    assert.equal((await request("/api/knowledge/doc-a", { method: "DELETE", token: tokenB })).status, 404);

    const knowledgeB = await request("/api/knowledge", { token: tokenB });
    assert.deepEqual((await knowledgeB.json()).documents.map(document => document.id), ["doc-b"]);
    assert.equal((await request("/api/workflows/workflow-b", { token: tokenB })).status, 200);
    assert.equal((await request("/api/knowledge/doc-b", { method: "DELETE", token: tokenB })).status, 200);
    const knowledgeBAfter = await request("/api/knowledge", { token: tokenB });
    assert.deepEqual((await knowledgeBAfter.json()).documents, []);

    const logoutB = await request("/api/auth/logout", { method: "POST", token: tokenB });
    assert.equal(logoutB.status, 200);
    assert.equal((await request("/api/agents", { token: tokenB })).status, 401, "logout revokes the database session");
    assert.equal((await request("/api/agents", { token: tokenA })).status, 200, "another workspace session remains active");
  } finally {
    if (child && child.exitCode === null) {
      child.kill("SIGTERM");
      await Promise.race([
        new Promise(resolve => child.once("exit", resolve)),
        new Promise(resolve => setTimeout(resolve, 3000)),
      ]);
      if (child.exitCode === null) child.kill("SIGKILL");
    }
    if (dataDir) await rm(dataDir, { recursive: true, force: true });
    await pool.end();
    const cleanup = new Client({ connectionString });
    await cleanup.connect();
    await cleanup.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await cleanup.end();
  }
});
