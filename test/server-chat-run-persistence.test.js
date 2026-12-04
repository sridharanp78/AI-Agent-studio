import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../server.js", import.meta.url), "utf8");
const chatStart = source.indexOf('if (req.method === "POST" && pathname === "/api/chat")');
const chatEnd = source.indexOf('return json(res, 404, { error: "API route not found." });', chatStart);
const chat = source.slice(chatStart, chatEnd);

test("chat run count and run history persist with one state write", () => {
  assert.ok(chatStart >= 0 && chatEnd > chatStart);
  const runCount = chat.indexOf("agent.runs=(agent.runs||0)+1");
  const history = chat.indexOf("db.runs.unshift");
  const persist = chat.indexOf("await saveDB()");
  assert.ok(runCount >= 0 && history > runCount);
  assert.ok(persist > history);
  assert.equal((chat.match(/await saveDB\(\)/g) || []).length, 1);
});
