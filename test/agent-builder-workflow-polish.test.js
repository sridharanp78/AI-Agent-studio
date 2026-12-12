import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const build = await readFile(new URL("../scripts/build-pages.mjs", import.meta.url), "utf8");
const styles = await readFile(new URL("../workflow-editor-polish.css", import.meta.url), "utf8");
const app = await readFile(new URL("../app-main.js", import.meta.url), "utf8");

test("Agent Builder visual refresh is loaded by both server and Pages builds", () => {
  assert.match(html, /href=["']\/workflow-editor-polish\.css(?:\?[^"']*)?["']/);
  assert.match(build, /"workflow-editor-polish\.css"/);
});

test("workflow canvas and node library use the light Studio palette", () => {
  assert.match(styles, /\.canvas\{[^}]*background-color:#fbfcff!important/s);
  assert.match(styles, /\.canvas \.node\{[^}]*background:#fff!important/s);
  assert.match(styles, /\.n8n-node-library\{[^}]*background:#f8faff/s);
  assert.match(styles, /@media\(max-width:760px\)/);
});

test("Agent Builder keeps graph editing and workflow controls available", () => {
  const start = app.indexOf("function workflows()");
  assert.ok(start >= 0);
  const editor = app.slice(start, start + 16000);
  for (const control of ["id=\"canvas\"", "id=\"workflowNodeSearch\"", "id=\"connectNodes\"", "id=\"autoArrangeNodes\"", "id=\"deleteWorkflowNode\"", "id=\"nodeConfigPanel\""]) {
    assert.ok(editor.includes(control), "Missing editor control: " + control);
  }
});

test("Agent Builder node context menu supports accessible keyboard search and selection", () => {
  assert.match(app, /aria-label="Search nodes to add"/);
  assert.match(app, /role="listbox" aria-label="Matching node types"/);
  assert.match(app, /item\.setAttribute\('role','option'\)/);
  assert.match(app, /e\.key==='ArrowDown'&&first/);
  assert.match(app, /e\.key==='Enter'&&first/);
  assert.match(app, /results\.addEventListener\('keydown'/);
});
