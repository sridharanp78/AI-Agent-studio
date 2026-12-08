import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const username = "integration-user";
const password = "integration-pass";
let serverProcess;
let baseUrl;
let dataDir;
let authHeader;

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.listen(0, "127.0.0.1", error => error ? reject(error) : resolve()));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function request(route, options = {}) {
  return fetch(baseUrl + route, {
    ...options,
    headers: {
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...(options.auth === false ? {} : { authorization: authHeader }),
      ...options.headers
    }
  });
}

before(async () => {
  const port = await freePort();
  dataDir = await mkdtemp(path.join(tmpdir(), "ai-agent-studio-api-"));
  authHeader = "Basic " + Buffer.from(username + ":" + password).toString("base64");
  const env = { ...process.env, PORT: String(port), HOST: "127.0.0.1", DATA_DIR: dataDir, APP_ACCESS_USER: username, APP_ACCESS_PASSWORD: password };
  delete env.DATABASE_URL;
  delete env.OPENAI_API_KEY;
  serverProcess = spawn(process.execPath, ["server.js"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
  baseUrl = "http://127.0.0.1:" + port;
  let output = "";
  serverProcess.stdout.on("data", chunk => { output += chunk.toString(); });
  serverProcess.stderr.on("data", chunk => { output += chunk.toString(); });
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (serverProcess.exitCode !== null) throw new Error("Test server exited early: " + output);
    try {
      const response = await fetch(baseUrl + "/api/health");
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  serverProcess.kill("SIGTERM");
  throw new Error("Test server did not become ready: " + output);
});

after(async () => {
  if (serverProcess && serverProcess.exitCode === null) {
    serverProcess.kill("SIGTERM");
    await Promise.race([
      new Promise(resolve => serverProcess.once("exit", resolve)),
      new Promise(resolve => setTimeout(resolve, 3000))
    ]);
    if (serverProcess.exitCode === null) serverProcess.kill("SIGKILL");
  }
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

test("health endpoint is public and reports the API as ready", async () => {
  const response = await request("/api/health", { auth: false });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.service, "AI Agent Studio API");
  assert.equal("storage" in body, false, "public health does not reveal deployment configuration");
  assert.equal("agentProviders" in body, false, "public health does not reveal configured AI providers");
  assert.equal("slackConfigured" in body, false, "public health does not reveal integration configuration");
});

test("Basic authentication is checked before session routes, private APIs, and static assets", async () => {
  for (const route of ["/api/auth/login", "/api/auth/session", "/api/auth/logout", "/api/agents", "/"]) {
    const response = await fetch(baseUrl + route, { method: route.endsWith("/login") || route.endsWith("/logout") ? "POST" : "GET" });
    assert.equal(response.status, 401, route + " must remain behind the deployment-wide Basic Auth gate");
    assert.match(response.headers.get("www-authenticate") || "", /Basic/);
  }
  const invalid = await fetch(baseUrl + "/api/agents", { headers: { authorization: "Basic " + Buffer.from(username + ":wrong-password").toString("base64") } });
  assert.equal(invalid.status, 401, "incorrect passwords are rejected");
});

test("agent and workflow create, update, and read operations persist across requests", async () => {
  const created = await request("/api/agents", { method: "POST", body: JSON.stringify({ name: "Integration agent", role: "Support" }) });
  assert.equal(created.status, 201);
  const agent = (await created.json()).agent;
  assert.ok(agent.id);

  const workflowData = { nodes: [{ id: "start", type: "START" }, { id: "reply", type: "LLM" }], links: [{ from: "start", to: "reply" }], groups: [] };
  const createdWorkflow = await request("/api/workflows", {
    method: "POST",
    body: JSON.stringify({ name: "Runtime integration workflow", kind: "agent", agentId: agent.id })
  });
  assert.equal(createdWorkflow.status, 201);
  const workflowId = (await createdWorkflow.json()).workflow.id;
  const saved = await request("/api/workflows/" + encodeURIComponent(workflowId), {
    method: "PUT",
    body: JSON.stringify({ name: "Runtime integration workflow", nodes: workflowData.nodes, links: workflowData.links, data: workflowData, kind: "agent", agentId: agent.id })
  });
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).workflow.id, workflowId);

  const agentUpdate = await request("/api/agents/" + encodeURIComponent(agent.id), { method: "PATCH", body: JSON.stringify({ workflowData }) });
  assert.equal(agentUpdate.status, 200);
  assert.equal((await agentUpdate.json()).agent.workflowData.nodes.length, 2);

  const readBack = await request("/api/workflows/" + encodeURIComponent(workflowId));
  assert.equal(readBack.status, 200);
  const workflow = (await readBack.json()).workflow;
  assert.equal(workflow.nodes.length, 2);
  assert.equal(workflow.links[0].to, "reply");
});

test("knowledge documents upload, list, assign, delete, and detach from agents", async () => {
  const createdAgent = await request("/api/agents", { method: "POST", body: JSON.stringify({ name: "Knowledge integration agent" }) });
  const agent = (await createdAgent.json()).agent;
  const text = "Workflow recovery instructions: retry transient failures and preserve a local copy.";
  const uploaded = await request("/api/knowledge", {
    method: "POST",
    body: JSON.stringify({ name: "recovery-guide.txt", mimeType: "text/plain", contentBase64: Buffer.from(text).toString("base64") })
  });
  assert.equal(uploaded.status, 201);
  const document = (await uploaded.json()).document;
  assert.equal(document.name, "recovery-guide.txt");
  assert.ok(document.chunkCount >= 1);

  const assignment = await request("/api/agents/" + encodeURIComponent(agent.id), {
    method: "PATCH",
    body: JSON.stringify({ knowledgeIds: [document.id] })
  });
  assert.deepEqual((await assignment.json()).agent.knowledgeIds, [document.id]);

  const listed = await request("/api/knowledge");
  assert.ok((await listed.json()).documents.some(item => item.id === document.id));

  const deleted = await request("/api/knowledge/" + encodeURIComponent(document.id), { method: "DELETE" });
  assert.equal(deleted.status, 200);
  const agents = await request("/api/agents");
  const remaining = (await agents.json()).agents.find(item => item.id === agent.id);
  assert.deepEqual(remaining.knowledgeIds, []);
});

test("repeated failed app authentication attempts are throttled", async () => {
  const invalidAuthorization = "Basic " + Buffer.from(username + ":wrong-password").toString("base64");
  const statuses = [];
  for (let attempt = 0; attempt < 11; attempt++) {
    const response = await fetch(baseUrl + "/api/agents", { headers: { authorization: invalidAuthorization } });
    statuses.push(response.status);
  }
  assert.deepEqual(statuses, [...Array(10).fill(401), 429]);
});

test("HTTP responses include baseline browser security headers", async () => {
  const response = await fetch(baseUrl + "/api/health");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.match(response.headers.get("content-security-policy") || "", /frame-ancestors 'none'/);
  assert.match(response.headers.get("permissions-policy") || "", /camera=\(\)/);
  assert.equal(response.headers.get("cross-origin-opener-policy"), "same-origin");
});
