import test from "node:test";
import assert from "node:assert/strict";
import { transformWorkflowContext } from "../workflow-transform.js";

test("maps literal values and interpolated context paths", () => {
  const result = transformWorkflowContext({
    context: { payload: { name: "Asha", amount: 125 }, status: "pending" },
    mapping: {
      customer: "{{payload.name}}",
      total: "{{payload.amount}}",
      label: "Request {{status}} for {{payload.name}}",
      approved: false,
    },
  });
  assert.deepEqual(result, {
    payload: { name: "Asha", amount: 125 },
    status: "pending",
    customer: "Asha",
    total: 125,
    label: "Request pending for Asha",
    approved: false,
  });
});

test("preserves nested arrays, objects, booleans, numbers and null values", () => {
  const result = transformWorkflowContext({
    context: { items: [{ sku: "A-1" }, { sku: "B-2" }] },
    mapping: {
      firstSku: "{{items[0].sku}}",
      payload: {
        active: true,
        count: 2,
        optional: null,
        skus: ["{{items[0].sku}}", "{{items[1].sku}}"],
      },
    },
  });
  assert.deepEqual(result.payload, {
    active: true,
    count: 2,
    optional: null,
    skus: ["A-1", "B-2"],
  });
  assert.equal(result.firstSku, "A-1");
});

test("missing paths become null for typed expressions and empty text in templates", () => {
  const result = transformWorkflowContext({
    context: {},
    mapping: { missing: "{{payload.id}}", message: "ID={{payload.id}}" },
  });
  assert.equal(result.missing, null);
  assert.equal(result.message, "ID=");
});

test("does not mutate the incoming context", () => {
  const context = { payload: { name: "before" } };
  const result = transformWorkflowContext({ context, mapping: { name: "{{payload.name}}" } });
  assert.deepEqual(context, { payload: { name: "before" } });
  assert.equal(result.name, "before");
});

test("rejects invalid JSON, non-object mappings and oversized input", () => {
  assert.throws(() => transformWorkflowContext({ mapping: "{" }), /valid JSON/);
  assert.throws(() => transformWorkflowContext({ mapping: "[]" }), /JSON object/);
  assert.throws(() => transformWorkflowContext({ mapping: "x".repeat(10_001) }), /10 KB/);
  assert.throws(() => transformWorkflowContext({ mapping: { large: "x".repeat(10_001) } }), /10 KB/);
});

test("rejects unsafe prototype paths and output keys", () => {
  assert.throws(() => transformWorkflowContext({ context: {}, mapping: { value: "{{constructor.prototype}}" } }), /valid context path|prototype/);
  const unsafe = JSON.parse('{"__proto__":{"polluted":true}}');
  assert.throws(() => transformWorkflowContext({ mapping: unsafe }), /forbidden field/);
  assert.equal({}.polluted, undefined);
});

test("bounds nested mapping depth and total mapping values", () => {
  let nested = "value";
  for (let index = 0; index < 14; index += 1) nested = { child: nested };
  assert.throws(() => transformWorkflowContext({ mapping: { nested } }), /nested too deeply/);
  const large = Object.fromEntries(Array.from({ length: 101 }, (_, index) => ["field" + index, index]));
  assert.throws(() => transformWorkflowContext({ mapping: large }), /at most 100/);
});
