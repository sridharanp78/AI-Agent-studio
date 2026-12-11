import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../app-main.js", import.meta.url), "utf8");
const start = source.indexOf("function queueWorkflowBackendSave");
const end = source.indexOf("function persistWorkflow", start);
assert.ok(start >= 0 && end > start, "workflow save function must exist");
const saveFunction = source.slice(start, end);

function harness(fetchImpl) {
  const timers = [];
  const status = { textContent: "" };
  const context = {
    activeWorkflowId: "workflow-runtime-test",
    activeStoreTemplateKey: "",
    agents: [],
    document: { getElementById(id) { return id === "workflowSaveStatus" ? status : id === "workflowName" ? { value: "Runtime test" } : null; } },
    localStorage: { getItem() { return null; } },
    window: {},
    WORKFLOW_COLLECTION_KEY: "ai-studio-workflows-v1",
    getWorkflowItems() { return []; },
    safeWorkflowStorageWrite() { return true; },
    fetch: fetchImpl,
    console: { warn() {} },
    setTimeout(callback, delay) {
      if (delay === 650) timers.push(callback);
      else queueMicrotask(callback);
      return timers.length;
    },
    clearTimeout() {},
    JSON, Object, String, Math, Promise, Date, encodeURIComponent, Error
  };
  vm.runInNewContext(saveFunction, context);
  return { context, timers, status };
}

function response(status = 200, body = { workflow: { id: "backend-workflow-id" } }) {
  return { ok: status >= 200 && status < 300, status, async json() { return body; } };
}

test("workflow save updates an existing canonical backend ID with PUT", async () => {
  let calls = 0;
  const h = harness(async (url, options = {}) => {
    calls++;
    assert.match(url, /\/api\/workflows\/persisted-backend-id$/);
    assert.equal(options.method, "PUT");
    return response(200, { workflow: { id: "persisted-backend-id" } });
  });
  h.context.queueWorkflowBackendSave(
    { nodes: [{ id: "existing" }], links: [] },
    { id: "local-workflow-id", backendId: "persisted-backend-id", name: "Runtime test" },
  );
  await h.timers.shift()();
  assert.equal(calls, 1);
  assert.match(h.status.textContent, /^Saved to backend/);
});

test("workflow save adopts a legacy local ID when that backend workflow already exists", async () => {
  const calls = [];
  const h = harness(async (url, options = {}) => {
    calls.push({ url, method: options.method });
    if (options.method === "GET") return response(200, { workflow: { id: "legacy-local-id" } });
    return response(200, { workflow: { id: "legacy-local-id" } });
  });
  h.context.activeWorkflowId = "legacy-local-id";
  h.context.queueWorkflowBackendSave(
    { nodes: [], links: [] },
    { id: "legacy-local-id", name: "Runtime test" },
  );
  await h.timers.shift()();
  assert.deepEqual(calls.map(call => call.method), ["GET", "PUT"]);
  assert.match(calls[1].url, /legacy-local-id$/);
  assert.match(h.status.textContent, /^Saved to backend/);
});

test("workflow save skips backend agent metadata PATCH for browser-only local agents", async () => {
  const calls = [];
  const h = harness(async (url, options = {}) => {
    calls.push({ url, method: options.method });
    if (options.method === "GET") return response(404, { error: "not found" });
    return response(201);
  });
  h.context.activeWorkflowId = "agent-wf-seed-1";
  h.context.agents = [{ id: "seed-1", localOnly: true }];
  h.context.queueWorkflowBackendSave(
    { nodes: [{ id: "n1" }], links: [] },
    { id: "agent-wf-seed-1", agentId: "seed-1", name: "Local demo agent workflow" },
  );
  await h.timers.shift()();
  assert.deepEqual(calls.map(call => call.method), ["GET", "POST"]);
  assert.ok(calls.every(call => !call.url.includes("/api/agents/")));
  assert.match(h.status.textContent, /^Saved to backend/);
});

test("workflow save retries a transient HTTP 503 and succeeds on the next attempt", async () => {
  let postCalls = 0, calls = 0;
  const h = harness(async (url, options = {}) => {
    calls++;
    if (options.method === "GET") return response(404, { error: "not found" });
    postCalls++;
    return postCalls === 1 ? response(503) : response(201);
  });
  h.context.queueWorkflowBackendSave({ nodes: [{ id: "n1" }], links: [] }, { name: "Runtime test" });
  assert.equal(h.timers.length, 1);
  await h.timers.shift()();
  assert.equal(calls, 4);
  assert.equal(postCalls, 2);
  assert.match(h.status.textContent, /^Saved to backend/);
});

test("workflow save retries a temporary network exception", async () => {
  let calls = 0;
  const h = harness(async (url, options = {}) => {
    calls++;
    if (calls === 1) throw new TypeError("network unavailable");
    if (options.method === "GET") return response(404, { error: "not found" });
    return response(201);
  });
  h.context.queueWorkflowBackendSave({ nodes: [], links: [] }, { name: "Runtime test" });
  await h.timers.shift()();
  assert.equal(calls, 3);
  assert.match(h.status.textContent, /^Saved to backend/);
});

test("workflow save does not retry a client-side 401 response", async () => {
  let calls = 0;
  const h = harness(async () => { calls++; return response(401); });
  h.context.queueWorkflowBackendSave({ nodes: [], links: [] }, { name: "Runtime test" });
  await h.timers.shift()();
  assert.equal(calls, 1);
  assert.match(h.status.textContent, /backend sync failed/);
});

test("workflow save stops after three failed server attempts and retains the recovery message", async () => {
  let calls = 0, postCalls = 0;
  const h = harness(async (url, options = {}) => {
    calls++;
    if (options.method === "GET") return response(404, { error: "not found" });
    postCalls++;
    return response(503);
  });
  h.context.queueWorkflowBackendSave({ nodes: [], links: [] }, { name: "Runtime test" });
  await h.timers.shift()();
  assert.equal(calls, 6);
  assert.equal(postCalls, 3);
  assert.match(h.status.textContent, /Local copy saved/);
});

test("browser-only sample agent workflows stay local and never PATCH a missing backend agent", async () => {
  let calls = 0;
  const h = harness(async () => { calls++; throw new Error("backend must not be called for a local preview agent"); });
  h.context.agents = [{ id: "seed-1", localOnly: true }];
  h.context.queueWorkflowBackendSave(
    { nodes: [{ id: "sample-node" }], links: [] },
    { id: "agent-wf-seed-1", agentId: "seed-1", name: "Preview agent workflow" },
  );
  assert.equal(h.timers.length, 0, "local preview workflow should not schedule backend synchronization");
  assert.equal(calls, 0);
  assert.match(h.status.textContent, /Saved locally.*browser-only preview agents/);
});

test("local fallback agent IDs stay local even if the localOnly marker is missing", async () => {
  let calls = 0;
  const h = harness(async () => { calls++; throw new Error("backend must not be called for a local fallback ID"); });
  h.context.queueWorkflowBackendSave(
    { nodes: [], links: [] },
    { id: "agent-wf-local-123", agentId: "local-123", name: "Fallback agent workflow" },
  );
  assert.equal(h.timers.length, 0);
  assert.equal(calls, 0);
  assert.match(h.status.textContent, /Saved locally/);
});
