import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const library = await readFile(new URL("../workflow-library.js", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");

test("Workflow navigation opens a project-card library by default", () => {
  assert.match(library, /window\.workflowLibraryMode=true/);
  assert.match(library, /window\.workflows=function\(\)\{return window\.workflowLibraryMode===false\?original\(\):libraryPage\(\);\}/);
  assert.match(library, /Workflow Library/);
  assert.match(library, /data-workflow-import/);
});

test("library includes only templates explicitly marked open source", () => {
  assert.match(library, /t\.openSource===true/);
  assert.match(library, /Comfy-Org\/workflow_templates/);
  assert.match(library, /MIT license/);
});

test("library cards show project metadata and import/share actions without graph previews", () => {
  assert.match(library, /data-workflow-share=/);
  assert.match(library, /Import to Agent Builder/);
  assert.match(library, /Agents/);
  assert.match(library, /ComfyUI JSON/);
  assert.doesNotMatch(library, /blueprintGraphMarkup|storeMiniWorkflow/);
});

test("import converts source graph nodes and links into an editable Agent Builder draft", () => {
  assert.match(library, /function graphFrom\(source\)/);
  assert.match(library, /type:'Code'/);
  assert.match(library, /localStorage\.setItem\('ai-studio-active-workflow-id'/);
  assert.match(library, /window\.workflowLibraryMode=false/);
  assert.match(library, /window\.render\('workflows'\)/);
  assert.match(library, /ai-studio-import-source-/);
});

test("the library script loads after the Agent Builder application", () => {
  const appIndex = html.indexOf('/app-main.js');
  const libraryIndex = html.indexOf('/workflow-library.js');
  assert.ok(appIndex >= 0 && libraryIndex > appIndex);
});
