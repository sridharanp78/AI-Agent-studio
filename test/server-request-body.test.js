import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";

const serverSource = await readFile(new URL("../server.js", import.meta.url), "utf8");
const readBodyMatch = serverSource.match(/function readBody\\(req\\) \\{[\\s\\S]*?\\n\\}/);
assert.ok(readBodyMatch, "server.js must define readBody");
const createReadBody = new Function("MAX_BODY", "Buffer", readBodyMatch[0] + "; return readBody;");
function requestWith(chunks) {
  const req = new EventEmitter();
  req.destroyed = false;
  req.destroy = () => { req.destroyed = true; };
  const promise = createReadBody(8, Buffer)(req);
  for (const chunk of chunks) req.emit("data", chunk);
  req.emit("end");
  return { promise, req };
}

test("request body limit counts UTF-8 bytes, not JavaScript characters", async () => {
  const body = Buffer.from(JSON.stringify("éééé"), "utf8");
  assert.ok(body.toString("utf8").length <= 8, "fixture must fit the old character-count limit");
  assert.ok(body.length > 8, "fixture must exceed the byte limit");
  const { promise, req } = requestWith([body]);
  await assert.rejects(promise, /Request body too large/);
  assert.equal(req.destroyed, true);
});

test("request body parser accepts valid JSON split across chunks", async () => {
  const req = new EventEmitter();
  req.destroy = () => { throw new Error("valid request must not be destroyed"); };
  const parse = createReadBody(64, Buffer)(req);
  req.emit("data", Buffer.from('{"ok":'));
  req.emit("data", Buffer.from("true}"));
  req.emit("end");
  assert.deepEqual(await parse, { ok: true });
});

test("request body parser rejects malformed JSON", async () => {
  const req = new EventEmitter();
  req.destroy = () => {};
  const parse = createReadBody(64, Buffer)(req);
  req.emit("data", Buffer.from("{invalid"));
  req.emit("end");
  await assert.rejects(parse, /Invalid JSON body/);
});
