import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { createServer as createHttpServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const serverPath = fileURLToPath(new URL("../server.js", import.meta.url));

async function unusedPort() {
  const probe = createServer();
  await new Promise((resolve, reject) => probe.once("error", reject).listen(0, "127.0.0.1", resolve));
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  return port;
}

test("authenticated HTTP API persists agents and canonical workflows across restarts", async t => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "ai-agent-studio-api-"));
  const port = await unusedPort();
  const base = `http://127.0.0.1:${port}`;
  const providerPort = await unusedPort();
  const providerBase = `http://127.0.0.1:${providerPort}`;
  const providerRequests = [];
  const provider = createHttpServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    providerRequests.push({ path: req.url, body });
    res.writeHead(200, { "content-type": "application/json" });
    if (req.url === "/embeddings") {
      const inputs = Array.isArray(body.input) ? body.input : [body.input];
      res.end(JSON.stringify({ data: inputs.map((_, index) => ({ index, embedding: [1, 0] })) }));
    } else if (req.url === "/chat/completions") {
      res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Mock provider response grounded in assigned knowledge." } }], usage: { prompt_tokens: 10, completion_tokens: 8, total_tokens: 18 } }));
    } else {
      res.end(JSON.stringify({ error: { message: "Unsupported mock provider route" } }));
    }
  });
  await new Promise((resolve, reject) => provider.once("error", reject).listen(providerPort, "127.0.0.1", resolve));
  const auth = "Basic " + Buffer.from("integration-user:integration-password").toString("base64");
  let child;

  const stopServer = async () => {
    if (!child || child.exitCode !== null) return;
    const current = child;
    current.kill("SIGTERM");
    await Promise.race([
      new Promise(resolve => current.once("exit", resolve)),
      new Promise(resolve => setTimeout(resolve, 3000))
    ]);
    if (current.exitCode === null) current.kill("SIGKILL");
    child = null;
  };

  const startServer = async () => {
    child = spawn(process.execPath, [serverPath], {
      env: {
        ...process.env,
        PORT: String(port),
        HOST: "127.0.0.1",
        DATA_DIR: dataDir,
        APP_ACCESS_USER: "integration-user",
        APP_ACCESS_PASSWORD: "integration-password",
        DATABASE_URL: "",
        OPENAI_API_KEY: "integration-test-key",
        OPENAI_BASE_URL: providerBase,
        GOOGLE_GEMINI_API_KEY: "gemini-integration-test-key",
        GEMINI_API_KEY: "",
        ANTHROPIC_API_KEY: "anthropic-integration-test-key"
      },
      stdio: ["ignore", "ignore", "pipe"]
    });
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", chunk => { stderr += chunk; });
    for (let attempt = 0; attempt < 80; attempt++) {
      if (child.exitCode !== null) throw new Error("API server exited during startup: " + stderr);
      try {
        const response = await fetch(base + "/api/health");
        if (response.ok) return;
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 75));
    }
    throw new Error("API server did not become ready: " + stderr);
  };

  const request = (route, options = {}) => fetch(base + route, {
    ...options,
    headers: {
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...(options.headers || {}),
      authorization: auth
    }
  });
  const json = async response => response.json();

  t.after(async () => {
    await stopServer();
    await new Promise(resolve => provider.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });

  await startServer();

  const publicHealth = await fetch(base + "/api/health");
  assert.equal(publicHealth.status, 200, "minimal health check remains available to the platform without credentials");
  const publicHealthStatus = await publicHealth.json();
  assert.equal(publicHealthStatus.ok, true);
  assert.equal("agentProviders" in publicHealthStatus, false, "public health does not reveal configured providers");
  assert.equal("slackConfigured" in publicHealthStatus, false, "public health does not reveal integration configuration");
  const health = await request("/api/health");
  assert.equal(health.status, 200, "authenticated health exposes readiness details to the dashboard");
  const healthStatus = await health.json();
  assert.equal(healthStatus.chatConfigured, true, "health distinguishes configured Playground chat");
  assert.deepEqual(healthStatus.agentProviders, { openai: true, googleGemini: true, anthropic: true }, "health reports supported Agent workflow providers without exposing credentials");
  assert.equal(JSON.stringify(healthStatus).includes("integration-test-key"), false, "health never exposes provider secrets");

  const denied = await fetch(base + "/api/agents");
  assert.equal(denied.status, 401, "workspace API rejects requests without Basic authentication");

  const invalidAgent = await request("/api/agents", { method: "POST", body: JSON.stringify({ name: " " }) });
  assert.equal(invalidAgent.status, 400, "agent creation validates required names");

  const invalidKnowledgeAgent = await request("/api/agents", {
    method: "POST",
    body: JSON.stringify({ name: "Invalid knowledge reference", knowledgeIds: ["not-in-this-workspace"] })
  });
  assert.equal(invalidKnowledgeAgent.status, 400, "agent creation rejects knowledge IDs outside the current workspace");

  const malformedKnowledgeAgent = await request("/api/agents", {
    method: "POST",
    body: JSON.stringify({ name: "Malformed knowledge reference", knowledgeIds: [42] })
  });
  assert.equal(malformedKnowledgeAgent.status, 400, "agent creation rejects malformed knowledge IDs instead of silently dropping them");

  const invalidMcpAgent = await request("/api/agents", {
    method: "POST",
    body: JSON.stringify({ name: "Foreign MCP reference", mcpTools: [{ server: "foreign-workspace-server", tool: "private-tool" }] })
  });
  assert.equal(invalidMcpAgent.status, 400, "agent creation rejects MCP tools not configured in this workspace");

  const createdAgentResponse = await request("/api/agents", {
    method: "POST",
    body: JSON.stringify({ name: "Integration Test Agent", instructions: "Test-only agent" })
  });
  assert.equal(createdAgentResponse.status, 201);
  const { agent } = await json(createdAgentResponse);
  assert.ok(agent.id);

  const invalidMcpAssignment = await request("/api/agents/" + agent.id, {
    method: "PATCH",
    body: JSON.stringify({ name: "Must not partially update", mcpTools: [{ server: "foreign-workspace-server", tool: "private-tool" }] })
  });
  assert.equal(invalidMcpAssignment.status, 400, "agent updates reject MCP tools outside the active workspace");
  const agentAfterInvalidMcpAssignment = await request("/api/agents");
  assert.equal((await json(agentAfterInvalidMcpAssignment)).agents[0].name, "Integration Test Agent", "rejected MCP assignments do not partially mutate the agent");

  const invalidWorkflowCreate = await request("/api/workflows", {
    method: "POST",
    body: JSON.stringify({ name: "Invalid linked agent", kind: "agent", agentId: "not-in-this-workspace" })
  });
  assert.equal(invalidWorkflowCreate.status, 400, "workflow creation rejects an agent outside the current workspace");

  const missingWorkflowUpdate = await request("/api/workflows/invalid-agent-link", {
    method: "PUT",
    body: JSON.stringify({ name: "Must not create", kind: "agent", agentId: agent.id })
  });
  assert.equal(missingWorkflowUpdate.status, 404, "workflow PUT is update-only and never creates a missing workflow");

  const seedWorkflowResponse = await request("/api/workflows", {
    method: "POST",
    body: JSON.stringify({ name: "Workspace-owned workflow", kind: "agent", agentId: agent.id })
  });
  assert.equal(seedWorkflowResponse.status, 201);
  const seedWorkflow = (await json(seedWorkflowResponse)).workflow;
  const invalidWorkflowUpdate = await request("/api/workflows/" + seedWorkflow.id, {
    method: "PUT",
    body: JSON.stringify({ name: "Invalid linked agent", kind: "agent", agentId: "not-in-this-workspace" })
  });
  assert.equal(invalidWorkflowUpdate.status, 400, "workflow updates reject an agent outside the current workspace");
  const invalidWorkflowLookup = await request("/api/workflows/" + seedWorkflow.id);
  assert.equal(invalidWorkflowLookup.status, 200, "a rejected workflow update preserves the existing workflow");
  assert.equal((await json(invalidWorkflowLookup)).workflow.name, "Workspace-owned workflow", "rejected workflow updates do not partially mutate state");
  const deleteSeedWorkflow = await request("/api/workflows/" + seedWorkflow.id, { method: "DELETE" });
  assert.equal(deleteSeedWorkflow.status, 200, "temporary workflow fixture is removed after its update-only assertions");

  const workflowData = {
    nodes: [
      { id: "trigger-1", type: "Trigger", title: "Request received" },
      { id: "agent-1", type: "Agent", title: "Review request" }
    ],
    links: [{ from: "trigger-1", to: "agent-1" }]
  };
  const workflowCreate = await request("/api/workflows", {
    method: "POST",
    body: JSON.stringify({ name: "Integration test workflow", kind: "agent", agentId: agent.id })
  });
  assert.equal(workflowCreate.status, 201, "workflow creation uses POST");
  const workflowId = (await json(workflowCreate)).workflow.id;
  const savedWorkflow = await request("/api/workflows/" + workflowId, {
    method: "PUT",
    body: JSON.stringify({
      name: "Integration test workflow",
      kind: "agent",
      agentId: agent.id,
      nodes: workflowData.nodes,
      links: workflowData.links,
      data: workflowData
    })
  });
  assert.equal(savedWorkflow.status, 200, "canonical workflow PUT updates an existing workflow");
  assert.deepEqual((await json(savedWorkflow)).workflow.nodes.map(node => node.id), ["trigger-1", "agent-1"]);

  const agentAfterWorkflowSave = await request("/api/agents");
  const agentList = await json(agentAfterWorkflowSave);
  assert.deepEqual(agentList.agents[0].workflowData.nodes.map(node => node.id), ["trigger-1", "agent-1"], "agent workflow metadata follows the canonical workflow");

  const executedWorkflow = await request("/api/workflows/run", {
    method: "POST",
    body: JSON.stringify({
      name: "Calculator integration",
      nodes: [
        { id: "trigger", type: "Trigger", title: "Start" },
        { id: "calculator", type: "Tool call", title: "Calculate", toolName: "calculator", toolInput: "2 + 3 * 4" }
      ],
      links: [{ from: "trigger", to: "calculator" }],
      input: { requestId: "integration-test" }
    })
  });
  assert.equal(executedWorkflow.status, 200, "workflow run endpoint executes supported backend tools");
  const execution = await json(executedWorkflow);
  assert.equal(execution.status, "completed");
  assert.equal(execution.outputs.calculator.result, 14, "calculator node respects arithmetic precedence");

  const foreignAgentRun = await request("/api/workflows/run", {
    method: "POST",
    body: JSON.stringify({ nodes: [{ id: "agent", type: "Agent", agentId: "not-in-this-workspace" }], links: [] })
  });
  assert.equal(foreignAgentRun.status, 400, "workflow execution rejects an agent outside the current workspace");

  const cyclicWorkflow = await request("/api/workflows/run", {
    method: "POST",
    body: JSON.stringify({
      name: "Invalid cycle",
      nodes: [{ id: "a", type: "Trigger" }, { id: "b", type: "Transform" }],
      links: [{ from: "a", to: "b" }, { from: "b", to: "a" }]
    })
  });
  assert.equal(cyclicWorkflow.status, 400, "workflow execution rejects cyclic graphs");
  assert.match((await json(cyclicWorkflow)).error, /cycle/i);

  const unsupportedNode = await request("/api/workflows/run", {
    method: "POST",
    body: JSON.stringify({ nodes: [{ id: "unknown", type: "Imaginary Integration" }], links: [] })
  });
  assert.equal(unsupportedNode.status, 400, "workflow execution rejects unsupported node types");

  const knowledgeUpload = await request("/api/knowledge", {
    method: "POST",
    body: JSON.stringify({
      name: "integration-notes.txt",
      mimeType: "text/plain",
      contentBase64: Buffer.from("Customer onboarding checklist and escalation policy.").toString("base64")
    })
  });
  assert.equal(knowledgeUpload.status, 201, "knowledge API accepts supported text documents");
  const uploadedDocument = (await json(knowledgeUpload)).document;
  assert.ok(uploadedDocument.id);
  const knowledgeList = await request("/api/knowledge");
  assert.equal((await json(knowledgeList)).documents.length, 1);

  const invalidKnowledgeAssignment = await request("/api/agents/" + agent.id, {
    method: "PATCH",
    body: JSON.stringify({ name: "Must not partially update", knowledgeIds: ["not-in-this-workspace"] })
  });
  assert.equal(invalidKnowledgeAssignment.status, 400, "agent updates reject knowledge IDs outside the current workspace");
  const agentAfterRejectedPatch = await request("/api/agents");
  assert.equal((await json(agentAfterRejectedPatch)).agents[0].name, "Integration Test Agent", "rejected agent updates do not partially mutate the agent");

  const assignedAgent = await request("/api/agents/" + agent.id, {
    method: "PATCH",
    body: JSON.stringify({ knowledgeIds: [uploadedDocument.id] })
  });
  assert.equal(assignedAgent.status, 200);
  assert.deepEqual((await json(assignedAgent)).agent.knowledgeIds, [uploadedDocument.id], "agents can be assigned uploaded knowledge");

  const invalidAgentChat = await request("/api/chat", {
    method: "POST",
    body: JSON.stringify({ agentId: "not-in-this-workspace", message: "Should not resolve another workspace agent" })
  });
  assert.equal(invalidAgentChat.status, 404, "chat rejects an agent ID outside the current workspace");

  const chatResponse = await request("/api/chat", {
    method: "POST",
    body: JSON.stringify({ agentId: agent.id, message: "What is the onboarding checklist?", history: [] })
  });
  assert.equal(chatResponse.status, 200, "Playground chat reaches the configured OpenAI-compatible provider");
  const chat = await json(chatResponse);
  assert.match(chat.reply, /Mock provider response/);
  assert.ok(chat.sources.some(source => source.document === "integration-notes.txt"), "chat response includes the retrieved knowledge source");
  const completionRequest = providerRequests.findLast(entry => entry.path === "/chat/completions");
  assert.ok(completionRequest, "the chat completion request reaches the provider");
  assert.match(completionRequest.body.messages[0].content, /Customer onboarding checklist and escalation policy/, "retrieved document text is included in the agent's system context");

  const knowledgeDelete = await request("/api/knowledge/" + uploadedDocument.id, { method: "DELETE" });
  assert.equal(knowledgeDelete.status, 200);
  const remainingKnowledge = await request("/api/knowledge");
  assert.equal((await json(remainingKnowledge)).documents.length, 0);
  const agentAfterKnowledgeDelete = await request("/api/agents");
  assert.deepEqual((await json(agentAfterKnowledgeDelete)).agents[0].knowledgeIds, [], "deleting a document clears agent references");

  const concurrentAgentNames = Array.from({ length: 12 }, (_, index) => "Concurrent Agent " + index);
  const concurrentCreates = await Promise.all(concurrentAgentNames.map(name => request("/api/agents", {
    method: "POST",
    body: JSON.stringify({ name })
  })));
  assert.ok(concurrentCreates.every(response => response.status === 201), "concurrent agent creates all complete successfully");

  await stopServer();
  await startServer();

  const workflowsAfterRestart = await request("/api/workflows");
  assert.equal(workflowsAfterRestart.status, 200);
  const savedList = await json(workflowsAfterRestart);
  assert.equal(savedList.workflows.length, 1, "workflow state survives an application restart");
  assert.equal(savedList.workflows[0].id, workflowId);

  const agentAfterRestart = await request("/api/agents");
  const persistedAgents = (await json(agentAfterRestart)).agents;
  assert.ok(persistedAgents.some(item => item.id === agent.id && item.name === "Integration Test Agent"), "original agent state survives an application restart");
  assert.deepEqual(persistedAgents.filter(item => concurrentAgentNames.includes(item.name)).map(item => item.name).sort(), [...concurrentAgentNames].sort(), "concurrent agent writes are all persisted across restart");

  const deleted = await request("/api/workflows/" + workflowId, { method: "DELETE" });
  assert.equal(deleted.status, 200);
  const missing = await request("/api/workflows/" + workflowId);
  assert.equal(missing.status, 404, "deleted workflows are no longer retrievable");
});
