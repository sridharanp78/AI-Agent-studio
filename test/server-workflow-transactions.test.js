import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../server.js", import.meta.url), "utf8");
const helperStart = source.indexOf("async function commitStateTransaction(build)");
const helperEnd = source.indexOf("\nfunction json(", helperStart);
assert.ok(helperStart >= 0 && helperEnd > helperStart, "shared transaction helper must exist");
const helper = source.slice(helperStart, helperEnd);
const createStart = source.indexOf('if (req.method === "POST" && pathname === "/api/workflows")');
const matchStart = source.indexOf("const workflowMatch =", createStart);
const updateStart = source.indexOf('if (workflowMatch && (req.method === "PUT" || req.method === "PATCH"))', matchStart);
const deleteStart = source.indexOf('if (workflowMatch && req.method === "DELETE")', updateStart);
const chatStart = source.indexOf('if (req.method === "POST" && pathname === "/api/chat")', deleteStart);
assert.ok(createStart >= 0 && matchStart > createStart && updateStart > matchStart && deleteStart > updateStart && chatStart > deleteStart);
const createRoute = source.slice(createStart, matchStart);
const updateRoute = source.slice(updateStart, deleteStart);
const deleteRoute = source.slice(deleteStart, chatStart);

test("shared state transaction locks before building and persisting a replacement snapshot", () => {
  const begin = helper.indexOf('client.query("BEGIN")');
  const lock = helper.indexOf("loadLockedDB(client)");
  const build = helper.indexOf("const outcome = build(latestDB)", lock);
  const update = helper.indexOf("UPDATE app_state SET payload = $1::jsonb");
  const commit = helper.indexOf('client.query("COMMIT")');
  const publish = helper.indexOf("db = outcome.nextDB", commit);
  assert.ok(begin >= 0 && begin < lock && lock < build);
  assert.ok(build < update && update < commit);
  assert.equal(publish, -1);
  assert.match(helper, /Keep PostgreSQL snapshots request-local/);
});

test("shared state transaction rolls back failures and releases its connection", () => {
  assert.match(helper, /client\.query\("ROLLBACK"\)/);
  assert.match(helper, /client\.release\(\)/);
  assert.match(helper, /outcome\.persist === false/);
});

test("workflow create, update, and delete all use the shared transaction helper", () => {
  assert.match(createRoute, /await commitStateTransaction\(/);
  assert.match(updateRoute, /await commitStateTransaction\(/);
  assert.match(deleteRoute, /await commitStateTransaction\(/);
});

test("agent-linked workflow updates replace both workflow and agent snapshots together", () => {
  assert.match(updateRoute, /const nextAgent = \{ \.\.\.agent, workflowData:/);
  assert.match(updateRoute, /return \{ nextDB: \{ \.\.\.current, workflows, agents \}, result: updated \}/);
  assert.match(deleteRoute, /const nextAgent = \{ \.\.\.current\.agents\[agentIndex\], workflowData,/);
  assert.match(deleteRoute, /return \{ nextDB: \{ \.\.\.current, workflows, agents \}, result: true \}/);
});

test("workflow delete returns not found without persisting an unchanged snapshot", () => {
  assert.match(deleteRoute, /if \(!removed\) return \{ nextDB: current, result: false, persist: false \}/);
});

test("workflow API matcher remains a valid escaped path expression", () => {
  assert.ok(source.includes(String.raw`pathname.match(/^\/api\/workflows\/([\w-]+)$/);`));
});
