import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../app-main.js", import.meta.url), "utf8");
const start = source.indexOf("function safeWorkflowStorageWrite");
const end = source.indexOf("let workflowLinks", start);
assert.ok(start >= 0 && end > start, "workflow storage helper must exist");
const helper = source.slice(start, end);

function harness(write) {
  const calls = [];
  const toast = { textContent: "", classList: { remove(name) { calls.push(["toast-remove", name]); } } };
  const context = {
    localStorage: {
      setItem(key, value) { calls.push(["set", key, value]); return write(key, value); },
      removeItem(key) { calls.push(["remove", key]); }
    },
    console: { warn() {} },
    document: { getElementById() { return toast; } },
    workflowStorageWarningShown: false,
    WORKFLOW_COLLECTION_KEY: "ai-studio-workflows-v1"
  };
  vm.runInNewContext(helper, context);
  return { context, calls, toast };
}

test("quota errors never delete the cached workflow collection", () => {
  const { context, calls, toast } = harness(() => {
    const error = new Error("Storage full");
    error.name = "QuotaExceededError";
    throw error;
  });
  const saved = context.safeWorkflowStorageWrite("ai-studio-workflow-v1", "{\"nodes\":[]}");
  assert.equal(saved, false);
  assert.equal(calls.filter(([kind]) => kind === "remove").length, 0);
  assert.equal(calls.filter(([kind]) => kind === "set").length, 1);
  assert.match(toast.textContent, /Existing saved workflows were kept/);
  assert.match(toast.textContent, /may not be cached locally/);
});

test("successful workflow cache writes return true without displaying a warning", () => {
  const { context, calls, toast } = harness(() => true);
  assert.equal(context.safeWorkflowStorageWrite("ai-studio-workflow-v1", "{}"), true);
  assert.equal(calls.filter(([kind]) => kind === "set").length, 1);
  assert.equal(toast.textContent, "");
});
