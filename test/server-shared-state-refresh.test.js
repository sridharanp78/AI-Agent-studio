import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../server.js", import.meta.url), "utf8");
const loaderStart = source.indexOf("async function loadLockedDB(client)");
const loaderEnd = source.indexOf("\nlet dbWriteQueue", loaderStart);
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

test("agent, workflow, knowledge, chat, and workflow execution read current shared state", () => {
  const reads = [
    'if (req.method === "GET" && pathname === "/api/agents")',
    'if (req.method === "GET" && pathname === "/api/workflows")',
    'if (req.method === "GET" && pathname === "/api/knowledge")',
    'if (req.method === "POST" && pathname === "/api/chat")',
    'if (req.method === "POST" && pathname === "/api/workflows/run")'
  ];
  for (const marker of reads) {
    const start = source.indexOf(marker);
    assert.ok(start >= 0, "route exists: " + marker);
    const next = source.indexOf("\\n    if ", start + marker.length);
    const route = source.slice(start, next < 0 ? source.length : next);
    assert.match(route, /if \(pgPool\) db = await loadDB\(\)/, marker);
  }
});

test("read refresh loads application state and knowledge documents in one SQL snapshot", () => {
  const loadStart = source.indexOf("async function loadDB()");
  const loadEnd = source.indexOf("\\nlet db =", loadStart);
  const load = source.slice(loadStart, loadEnd);
  assert.match(load, /jsonb_agg\\(jsonb_build_object/);
  assert.match(load, /FROM app_state WHERE id = 1/);
  assert.match(load, /row\\.documents/);
  assert.doesNotMatch(load, /const documents = await pgPool\\.query\\("SELECT id, metadata, chunks FROM knowledge_documents ORDER BY created_at DESC"\\);\\s*return/);
});
