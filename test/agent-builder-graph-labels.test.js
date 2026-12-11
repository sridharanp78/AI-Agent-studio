import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const app = await readFile(new URL("../app-main.js", import.meta.url), "utf8");

test("workflow workspace uses the short Agent Builder title", () => {
  assert.match(app, /function workflows\(\)[\s\S]*?return head\('Agent Builder Graph'/);
});

test("workflow graph panel has a separate Workflow section heading", () => {
  assert.match(app, /<h3>Agent Builder<\/h3>/);
  assert.match(app, /<strong>Workflow<\/strong><\/div><div class="canvas" id="canvas"/);
  assert.doesNotMatch(app, /<h3>Visual workflow builder<\/h3>/);
});
