import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../server.js", import.meta.url), "utf8");
const uploadStart = source.indexOf('if (req.method === "POST" && pathname === "/api/knowledge")');
const deleteStart = source.indexOf('if(knowledgeMatch&&req.method==="DELETE")', uploadStart);
const credentialStart = source.indexOf("const credentialRoute =", deleteStart);
assert.ok(uploadStart >= 0 && deleteStart > uploadStart && credentialStart > deleteStart);
const upload = source.slice(uploadStart, deleteStart);
const deletion = source.slice(deleteStart, credentialStart);

test("knowledge upload stores document and app state in one PostgreSQL transaction", () => {
  const begin = upload.indexOf('client.query("BEGIN")');
  const lock = upload.indexOf("loadLockedDB(client)");
  const insert = upload.indexOf("INSERT INTO knowledge_documents");
  const stateUpdate = upload.indexOf("UPDATE app_state SET payload = $1::jsonb");
  const commit = upload.indexOf('client.query("COMMIT")');
  assert.ok(begin >= 0 && begin < lock && lock < insert);
  assert.ok(insert < stateUpdate && stateUpdate < commit);
  assert.match(upload, /client\.query\("ROLLBACK"\)/);
  assert.match(upload, /client\.release\(\)/);
});

test("knowledge deletion and agent knowledge references commit atomically", () => {
  const begin = deletion.indexOf('client.query("BEGIN")');
  const lock = deletion.indexOf("loadLockedDB(client)");
  const deleteDocument = deletion.indexOf('DELETE FROM knowledge_documents WHERE id = $1');
  const stateUpdate = deletion.indexOf("UPDATE app_state SET payload = $1::jsonb");
  const commit = deletion.indexOf('client.query("COMMIT")');
  assert.ok(begin >= 0 && begin < lock && lock < deleteDocument);
  assert.ok(deleteDocument < stateUpdate && stateUpdate < commit);
  assert.match(deletion, /knowledgeIds: \(agent\.knowledgeIds \|\| \[\]\)\.filter\(id => id !== documentId\)/);
  assert.match(deletion, /client\.query\("ROLLBACK"\)/);
  assert.match(deletion, /client\.release\(\)/);
});

test("knowledge upload and deletion keep committed snapshots request-local", () => {
  const uploadCommit = upload.indexOf('client.query("COMMIT")');
  const uploadPublish = upload.indexOf("db = nextDB", uploadCommit);
  const deleteCommit = deletion.indexOf('client.query("COMMIT")');
  const deletePublish = deletion.indexOf("db = nextDB", deleteCommit);
  assert.ok(uploadCommit >= 0);
  assert.ok(deleteCommit >= 0);
  assert.equal(uploadPublish, -1);
  assert.equal(deletePublish, -1);
  assert.match(upload, /const db = await loadLockedDB\(client\)/);
  assert.match(deletion, /const db = await loadLockedDB\(client\)/);
});
