import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../app-main.js", import.meta.url), "utf8");
const start = source.indexOf("function playgroundRequestFailure");
const end = source.indexOf("async function sendMessage", start);
assert.ok(start >= 0 && end > start, "Playground request error helper must exist");
const context = { String, Number };
vm.runInNewContext(source.slice(start, end), context);
const explain = context.playgroundRequestFailure;

test("missing provider key gives provider-neutral backend configuration guidance", () => {
  const result = explain(new Error("AI provider is not configured yet. Add OPENAI_API_KEY to your backend environment."));
  assert.match(result.message, /backend is responding/i);
  assert.match(result.message, /OPENAI_API_KEY/);
  assert.match(result.message, /redeploy the backend, and retry/i);
});

test("other HTTP 503 failures are described as temporary service failures", () => {
  const error = new Error("Upstream unavailable");
  error.status = 503;
  const result = explain(error);
  assert.match(result.message, /temporarily unavailable/);
  assert.match(result.message, /HTTP 503/);
});

test("network errors do not claim the app is a static frontend", () => {
  const result = explain(new TypeError("fetch failed"));
  assert.match(result.message, /connection and backend availability/i);
  assert.doesNotMatch(result.message, /static frontend|Preview mode/i);
});

test("failed Playground requests preserve the draft without persisting a fake assistant answer", async () => {
  const sendStart = source.indexOf("async function sendMessage");
  const sendEnd = source.indexOf("\n\nfunction escapeHtml", sendStart);
  assert.ok(sendStart >= 0 && sendEnd > sendStart, "sendMessage function must exist");
  const sendFunction = source.slice(sendStart, sendEnd);
  const catchStart = sendFunction.indexOf("}catch(e){");
  const catchEnd = sendFunction.indexOf("}finally{", catchStart);
  assert.ok(catchStart >= 0 && catchEnd > catchStart, "sendMessage catch block must exist");
  const catchBlock = sendFunction.slice(catchStart, catchEnd);
  assert.ok(catchBlock.includes("playgroundRequestFailure(e)"));
  assert.ok(catchBlock.includes("i.value=m"));
  assert.ok(!catchBlock.includes("chatHistory.push"));
  assert.doesNotMatch(catchBlock, /static frontend|Preview mode/);
});
