import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../server.js", import.meta.url), "utf8");
const start = source.indexOf('if (agentMatch && req.method === "PATCH")');
const end = source.indexOf('if (agentMatch && req.method === "DELETE")', start);
const route = source.slice(start, end);

test("agent patch rechecks existence under the shared PostgreSQL state lock", () => {
  const begin = route.indexOf('client.query("BEGIN")');
  const lock = route.indexOf("SELECT id FROM app_state WHERE id = 1 FOR UPDATE");
  const lookup = route.indexOf("const current = db.agents.find");
  const persist = route.indexOf("UPDATE app_state SET payload = $1::jsonb");
  const commit = route.indexOf('client.query("COMMIT")');
  assert.ok(begin >= 0 && begin < lock && lock < lookup);
  assert.ok(lookup < persist && persist < commit);
  assert.match(route, /client\.query\("ROLLBACK"\)/);
  assert.match(route, /client\.release\(\)/);
});

test("agent patch uses a replacement snapshot and publishes only after commit", () => {
  assert.match(route, /const updated = \{ \.\.\.current \}/);
  assert.match(route, /const nextDB = \{ \.\.\.db, agents: db\.agents\.map/);
  assert.ok(route.indexOf("db = nextDB", route.indexOf('client.query("COMMIT")')) > route.indexOf('client.query("COMMIT")'));
  assert.doesNotMatch(route, /current\[[^\]]+\]\s*=/);
});
