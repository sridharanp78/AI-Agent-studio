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

test("locked state loader reads the latest shared payload and knowledge rows", () => {
  assert.match(loader, /SELECT payload FROM app_state WHERE id = 1 FOR UPDATE/);
  assert.match(loader, /SELECT id, metadata, chunks FROM knowledge_documents/);
  assert.match(loader, /saved\.rows\[0\]\.payload/);
  assert.match(loader, /documents\.rows\.map/);
});

test("shared transactions build from freshly loaded PostgreSQL state", () => {
  assert.match(transaction, /const latestDB = await loadLockedDB\(client\)/);
  assert.match(transaction, /const outcome = build\(latestDB\)/);
  assert.doesNotMatch(transaction, /build\(db\)/);
});

test("credential, knowledge, and agent mutation transactions refresh state after locking", () => {
  const requiredRefreshes = [
    "if (req.method === \\"POST\\" && pathname === \\"/api/knowledge\\")",
    "if(knowledgeMatch&&req.method===\\"DELETE\\")",
    "if (credentialCollectionMatch &&",
    "if (activeCredentialMatch && req.method === \\"PUT\\")",
    "if (credentialItemMatch && req.method === \\"DELETE\\")",
    "if (agentMatch && req.method === \\"PATCH\\")",
    "if (agentMatch && req.method === \\"DELETE\\")"
  ];
  for (const marker of requiredRefreshes) {
    const start = source.indexOf(marker);
    assert.ok(start >= 0, "route exists: " + marker);
    const next = source.indexOf("\\n    if ", start + marker.length);
    const route = source.slice(start, next < 0 ? source.length : next);
    if (route.includes("client.query(\\"BEGIN\\")")) assert.match(route, /loadLockedDB\(client\)/, marker);
  }
});
