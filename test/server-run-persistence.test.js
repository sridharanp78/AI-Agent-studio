import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../server.js", import.meta.url), "utf8");
const executorStart = source.indexOf("async function executeWorkflow(body, state = db)");
const executorEnd = source.indexOf("\nfunction studioWorkflowDataFromN8n", executorStart);
const executor = source.slice(executorStart, executorEnd);
const createStart = source.indexOf('if (req.method === "POST" && pathname === "/api/agents")');
const agentMatch = source.indexOf("const agentMatch =", createStart);
const workflowRunStart = source.indexOf('if (req.method === "POST" && pathname === "/api/workflows/run")');
const workflowsStart = source.indexOf('if (req.method === "GET" && pathname === "/api/workflows")', workflowRunStart);
const chatStart = source.indexOf('if (req.method === "POST" && pathname === "/api/chat")');
const notFoundStart = source.indexOf('return json(res, 404, { error: "API route not found." });', chatStart);
const createRoute = source.slice(createStart, agentMatch);
const workflowRunRoute = source.slice(workflowRunStart, workflowsStart);
const chatRoute = source.slice(chatStart, notFoundStart);

test("workflow execution collects per-agent run counts without mutating shared state", () => {
  assert.match(executor, /agentRunCounts = new Map\(\)/);
  assert.match(executor, /agentRunCounts\.set\(agent\.id/);
  assert.doesNotMatch(executor, /agent\.runs\s*=|agent\.updatedAt\s*=/);
  assert.match(executor, /agentRunCounts: \[\.\.\.agentRunCounts\]/);
});

test("workflow run history and agent counters commit as one state transaction", () => {
  assert.match(workflowRunRoute, /const \{ agentRunCounts: workflowAgentRunCounts = \[\], \.\.\.publicResult \} = result/);
  assert.match(workflowRunRoute, /new Map\(workflowAgentRunCounts\)/);
  assert.match(workflowRunRoute, /const agents = current\.agents\.map/);
  assert.match(workflowRunRoute, /agentRunCounts\.get\(agent\.id\)/);
  assert.match(workflowRunRoute, /runs: \[run, \.\.\.current\.runs\]\.slice\(0, 500\)/);
  assert.match(workflowRunRoute, /publicResult\.status/);
  assert.doesNotMatch(workflowRunRoute, /db\.runs\.(unshift|push)|await saveDB\(/);
});

test("chat history and agent run counters commit in one replacement snapshot", () => {
  assert.match(chatRoute, /await commitStateTransaction\(current =>/);
  assert.match(chatRoute, /agents: agent \? current\.agents\.map/);
  assert.match(chatRoute, /runs: \[run, \.\.\.current\.runs\]\.slice\(0, 500\)/);
  assert.doesNotMatch(chatRoute, /agent\.runs\s*=|agent\.updatedAt\s*=|db\.runs\.(unshift|push)|await saveDB\(/);
});

test("agent creation uses the shared state transaction helper", () => {
  assert.match(createRoute, /await commitStateTransaction\(current =>/);
  assert.match(createRoute, /knowledgeIds: agent\.knowledgeIds\.filter\(id => current\.knowledge\.some\(doc => doc\.id === id\)\)/);
  assert.match(createRoute, /agents: \[nextAgent, \.\.\.current\.agents\]/);
  assert.match(createRoute, /result: nextAgent/);
  assert.doesNotMatch(createRoute, /db\.agents\.unshift|await saveDB\(/);
});
