import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../server.js", import.meta.url), "utf8");
const start = source.indexOf("async function saveDB(next = db)");
const end = source.indexOf("\\nasync function commitStateTransaction", start);
assert.ok(start >= 0 && end > start, "state save helper must exist");
const saveSection = source.slice(start, end);
const transactionStart = source.indexOf("async function commitStateTransaction(build)");
const transactionEnd = source.indexOf("\\nfunction json(", transactionStart);
const transaction = source.slice(transactionStart, transactionEnd);

test("direct saveDB fails closed when PostgreSQL is configured", () => {
  assert.match(saveSection, /if \(pgPool\) throw new Error\("PostgreSQL state writes must use commitStateTransaction\."/);
  assert.doesNotMatch(saveSection, /pgPool\\.connect|UPDATE app_state/);
});

test("PostgreSQL state changes must use the shared row-locked transaction helper", () => {
  assert.match(transaction, /client\.query\("BEGIN"\)/);
  assert.match(transaction, /loadLockedDB\(client\)/);
  assert.match(transaction, /const outcome = build\(latestDB\)/);
  assert.match(transaction, /UPDATE app_state SET payload = \$1::jsonb/);
  assert.match(transaction, /client\.query\("COMMIT"\)/);
  assert.match(transaction, /client\.query\("ROLLBACK"\)/);
  assert.match(transaction, /client\.release\(\)/);
});

test("local file persistence remains available without PostgreSQL", () => {
  assert.match(saveSection, /await mkdir\(DATA_DIR, \{ recursive: true \}\)/);
  assert.match(saveSection, /await writeFile\(DB_FILE, JSON\.stringify\(db, null, 2\), "utf8"\)/);
});
