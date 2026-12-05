import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../server.js", import.meta.url), "utf8");
const loaderStart = source.indexOf("async function loadLockedDB(client)");
const loaderEnd = source.indexOf("\nasync function saveDB", loaderStart);
const helperStart = source.indexOf("async function commitStateTransaction(build)");
const helperEnd = source.indexOf("\nfunction json(", helperStart);
const loader = source.slice(loaderStart, loaderEnd);
const transaction = source.slice(helperStart, helperEnd);

test("locked state loader reads latest payload and knowledge rows", () => {
  assert.match(loader, /SELECT payload FROM app_state WHERE id = 1 FOR UPDATE/);
  assert.match(loader, /SELECT id, metadata, chunks FROM knowledge_documents/);
  assert.match(loader, /saved\.rows\[0\]\.payload/);
  assert.match(loader, /documents\.rows\.map/);
});

test("shared transactions build from freshly loaded PostgreSQL state", () => {
  assert.match(transaction, /const latestDB = await loadLockedDB\(client\)/);
  assert.match(transaction, /const outcome = build\(latestDB\)/);
  const postgresBranch = transaction.slice(transaction.indexOf("const client = await pgPool.connect"));
  assert.doesNotMatch(postgresBranch, /build\\(db\\)/);
});

test("direct mutation routes reload shared state after acquiring the lock", () => {
  const markers = [
    'pathname === "/api/knowledge"',
    'knowledgeMatch&&req.method==="DELETE"',
    "credentialCollectionMatch &&",
    'activeCredentialMatch && req.method === "PUT"',
    'credentialItemMatch && req.method === "DELETE"',
    'agentMatch && req.method === "PATCH"',
    'agentMatch && req.method === "DELETE"'
  ];
  for (const marker of markers) {
    const start = source.indexOf(marker);
    assert.ok(start >= 0, "route exists: " + marker);
    const next = source.indexOf("\n    if ", start + marker.length);
    const route = source.slice(start, next < 0 ? source.length : next);
    if (route.includes('client.query("BEGIN")')) assert.match(route, /loadLockedDB\(client\)/, marker);
  }
});

test("agent, workflow, and knowledge list routes refresh shared state", () => {
  const reads = [
    'if (req.method === "GET" && pathname === "/api/agents")',
    'if (req.method === "GET" && pathname === "/api/workflows")',
    'if (req.method === "GET" && pathname === "/api/knowledge")'
  ];
  for (const marker of reads) {
    const start = source.indexOf(marker);
    assert.ok(start >= 0, "route exists: " + marker);
    const next = source.indexOf("\n    if ", start + marker.length);
    const route = source.slice(start, next < 0 ? source.length : next);
    assert.match(route, /const currentDB = pgPool \? await loadDB\(\) : db/, marker);
    assert.doesNotMatch(route, /db = await loadDB\(\)/, marker);
  }
});

test("chat and workflow executions use request-local refreshed snapshots", () => {
  const chatStart = source.indexOf('if (req.method === "POST" && pathname === "/api/chat")');
  const workflowStart = source.indexOf('if (req.method === "POST" && pathname === "/api/workflows/run")');
  const chatEnd = source.indexOf("\n    if ", chatStart + 1);
  const workflowEnd = source.indexOf("\n    if ", workflowStart + 1);
  const chatRoute = source.slice(chatStart, chatEnd);
  const workflowRoute = source.slice(workflowStart, workflowEnd);
  const executionStart = source.indexOf("async function executeWorkflow(body, state = db) {");
  const executionEnd = source.indexOf("\nfunction studioWorkflowDataFromN8n", executionStart);
  const execution = source.slice(executionStart, executionEnd);
  assert.match(chatRoute, /const chatDB = pgPool \? await loadDB\(\) : db/);
  assert.match(chatRoute, /chatDB\.agents\.find/);
  assert.match(chatRoute, /retrieveKnowledge\(agent,message,chatDB\)/);
  assert.match(workflowRoute, /const executionDB = pgPool \? await loadDB\(\) : db/);
  assert.match(workflowRoute, /executeWorkflow\(body, executionDB\)/);
  assert.match(execution, /state\.agents\.find/);
  assert.doesNotMatch(execution, /db\.agents\.find/);
  const patchStart = source.indexOf('if (agentMatch && req.method === "PATCH")');
  const patchEnd = source.indexOf('if (agentMatch && req.method === "DELETE")', patchStart);
  const patchRoute = source.slice(patchStart, patchEnd);
  assert.match(patchRoute, /const applyAgentPatch = \(current, state = db\)/);
  assert.match(patchRoute, /state\.knowledge\.some/);
  assert.match(patchRoute, /applyAgentPatch\(current, db\)/);
});


test("read refresh loads application state and knowledge documents in one SQL snapshot", () => {
  const loadStart = source.indexOf("async function loadDB()");
  const loadEnd = source.indexOf("\nlet db =", loadStart);
  const load = source.slice(loadStart, loadEnd);
  assert.match(load, /jsonb_agg\(jsonb_build_object/);
  assert.match(load, /FROM app_state WHERE id = 1/);
  assert.match(load, /row\.documents/);
  assert.doesNotMatch(load, /const documents = await pgPool\.query\("SELECT id, metadata, chunks FROM knowledge_documents ORDER BY created_at DESC"\);\s*return/);
});

test("PostgreSQL mutation routes do not assign refreshed snapshots to process-global state", () => {
  const assignments = source.match(/^\s{10,}db = (?:await loadLockedDB\(client\)|nextDB);$/gm) || [];
  assert.equal(assignments.length, 0);
  assert.equal((source.match(/const db = await loadLockedDB\(client\);/g) || []).length, 7);
});
