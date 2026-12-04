import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../server.js", import.meta.url), "utf8");
const start = source.indexOf('if (agentMatch && req.method === "DELETE")');
const end = source.indexOf('if (req.method === "POST" && pathname === "/api/workflows/run")', start);
assert.ok(start >= 0 && end > start, "agent deletion route must exist");
const route = source.slice(start, end);

test("PostgreSQL agent deletion locks application state before deleting credentials", () => {
  const begin = route.indexOf('await client.query("BEGIN")');
  const lock = route.indexOf('SELECT id FROM app_state WHERE id = 1 FOR UPDATE');
  const remove = route.indexOf("await deleteAgentCredentials({ pool: client, agentId })");
  const update = route.indexOf('UPDATE app_state SET payload = $1::jsonb, updated_at = now() WHERE id = 1');
  const commit = route.indexOf('await client.query("COMMIT")');
  assert.ok(begin >= 0 && begin < lock, "transaction must begin before acquiring row lock");
  assert.ok(lock < remove, "row lock must be acquired before credential deletion");
  assert.ok(remove < update, "credentials must be deleted before persisting agent removal");
  assert.ok(update < commit, "state update must commit with credential deletion");
});

test("agent deletion rechecks the agent after acquiring the row lock", () => {
  const lock = route.indexOf('SELECT id FROM app_state WHERE id = 1 FOR UPDATE');
  const recheck = route.indexOf('const agent = db.agents.find(item => item.id === agentId)', lock);
  assert.ok(lock >= 0 && recheck > lock, "agent existence must be rechecked after locking");
});

test("failed agent deletion does not restore a stale in-memory database snapshot", () => {
  assert.doesNotMatch(route, /const previousDB = db/);
  assert.doesNotMatch(route, /db = previousDB/);
});
