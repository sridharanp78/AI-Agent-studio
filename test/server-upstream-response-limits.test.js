import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../server.js", import.meta.url), "utf8");
const start = source.indexOf("async function readResponseTextLimited(response, maxBytes = 8 * 1024 * 1024) {");
const end = source.indexOf("\nasync function readJsonResponseLimited", start);
assert.ok(start >= 0 && end > start, "server.js must define bounded upstream response readers");
const helpers = source.slice(start, source.indexOf("\n\n", end + 1));
const { readResponseTextLimited, readJsonResponseLimited } = new Function(
  "Buffer",
  helpers + "; return { readResponseTextLimited, readJsonResponseLimited };"
)(Buffer);

async function* chunks(...values) {
  for (const value of values) yield Buffer.from(value);
}
function responseWithBody(body) { return { body }; }

test("bounded response reader combines chunked UTF-8 response bodies", async () => {
  assert.equal(await readResponseTextLimited(responseWithBody(chunks("hello ", "world"))), "hello world");
});
test("bounded response reader accepts a response exactly at the byte limit", async () => {
  assert.equal(await readResponseTextLimited(responseWithBody(chunks("1234")), 4), "1234");
});
test("bounded response reader rejects responses larger than the byte limit", async () => {
  await assert.rejects(readResponseTextLimited(responseWithBody(chunks("123", "45")), 4), /exceeded the allowed size limit/);
});
test("bounded JSON reader parses JSON and rejects oversized payloads", async () => {
  assert.deepEqual(await readJsonResponseLimited(responseWithBody(chunks('{"ok":', 'true}'))), { ok: true });
  await assert.rejects(readJsonResponseLimited(responseWithBody(chunks('{"payload":"too large"}')), 8), /exceeded the allowed size limit/);
});
test("bounded JSON reader treats empty and malformed responses as empty objects", async () => {
  assert.deepEqual(await readJsonResponseLimited(responseWithBody(null)), {});
  assert.deepEqual(await readJsonResponseLimited(responseWithBody(chunks("not-json"))), {});
});
