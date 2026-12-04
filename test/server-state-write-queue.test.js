import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../server.js", import.meta.url), "utf8");
const start = source.indexOf("let dbWriteQueue = Promise.resolve()");
const end = source.indexOf("\nfunction json(", start);
assert.ok(start >= 0 && end > start, "PostgreSQL saveDB implementation must exist");
const saveSection = source.slice(start, end);

test("ordinary PostgreSQL state writes serialize through a promise queue", () => {
  assert.match(saveSection, /dbWriteQueue\.then\(async \(\) =>/);
  assert.match(saveSection, /dbWriteQueue = write\.catch\(\(\) => \{\}\)/);
});

test("ordinary PostgreSQL state writes acquire the app_state row lock before snapshotting", () => {
  const connect = saveSection.indexOf("pgPool.connect()");
  const begin = saveSection.indexOf('client.query("BEGIN")');
  const lock = saveSection.indexOf('SELECT id FROM app_state WHERE id = 1 FOR UPDATE');
  const snapshot = saveSection.indexOf("const state = { ...db }");
  const update = saveSection.indexOf("UPDATE app_state SET payload = $1::jsonb");
  const commit = saveSection.indexOf('client.query("COMMIT")');
  assert.ok(connect >= 0 && connect < begin);
  assert.ok(begin < lock && lock < snapshot);
  assert.ok(snapshot < update && update < commit);
});

test("failed PostgreSQL state writes roll back and release their client", () => {
  assert.match(saveSection, /client\.query\("ROLLBACK"\)/);
  assert.match(saveSection, /client\.release\(\)/);
});
