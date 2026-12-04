import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../server.js", import.meta.url), "utf8");
const chatStart = source.indexOf('if (req.method === "POST" && pathname === "/api/chat")');
const chatEnd = source.indexOf('return json(res, 404, { error: "API route not found." });', chatStart);
const chat = source.slice(chatStart, chatEnd);

test("chat run count and run history persist with one state transaction", () => {
  assert.ok(chatStart >= 0 && chatEnd > chatStart);
  assert.match(chat, /await commitStateTransaction\(current =>/);
  assert.match(chat, /agents: agent \? current\.agents\.map/);
  assert.match(chat, /runs: \[run, \.\.\.current\.runs\]\.slice\(0, 500\)/);
  assert.doesNotMatch(chat, /agent\.runs\s*=|agent\.updatedAt\s*=|db\.runs\.unshift|await saveDB\(/);
});
