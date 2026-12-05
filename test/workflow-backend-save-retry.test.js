import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../app-main.js", import.meta.url), "utf8");
const start = source.indexOf("function queueWorkflowBackendSave");
const end = source.indexOf("function persistWorkflow", start);
const saveFunction = source.slice(start, end);

test("workflow backend saves retry transient network and server failures with a bounded backoff", () => {
  assert.ok(start >= 0 && end > start, "workflow save function is present");
  assert.match(saveFunction, /for\(let attempt=1;attempt<=3;attempt\+\+\)/);
  assert.match(saveFunction, /response\.status>=500/);
  assert.match(saveFunction, /await new Promise\(resolve=>setTimeout\(resolve,500\*Math\.pow\(2,attempt-1\)\)\)/);
  assert.match(saveFunction, /attempt===3/);
});

test("workflow backend saves do not retry client errors such as authentication or validation failures", () => {
  assert.match(saveFunction, /if\(error\.retryable===false\|\|attempt===3\)break/);
  assert.match(saveFunction, /retryable:response\.status>=500/);
});

test("agent workflow metadata is synchronized only after the canonical workflow save succeeds", () => {
  const workflowPut = saveFunction.indexOf("fetch('/api/workflows/");
  const agentPatch = saveFunction.indexOf("fetch('/api/agents/");
  assert.ok(workflowPut >= 0 && agentPatch > workflowPut);
  assert.match(saveFunction, /kind==='agent'&&agentId/);
});

test("failed backend synchronization keeps the local recovery copy and tells the user how to retry", () => {
  assert.match(source, /safeWorkflowStorageWrite\(WORKFLOW_STORAGE_KEY,serialized\)/);
  assert.match(saveFunction, /Local copy saved · backend sync failed; edit again to retry/);
});
