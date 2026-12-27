import test from "node:test";
import assert from "node:assert/strict";
import { executeWorkflowDataNode, executeWorkflowDateTimeNode, filterWorkflowItems } from "../workflow-data-nodes.js";

const context = { items: [{ id: 3, name: "c" }, { id: 1, name: "a" }, { id: 2, name: "b" }] };

test("Date & Time formats dates using ISO and locale-safe output", () => {
  const result = executeWorkflowDateTimeNode({
    context: { payload: { date: "2026-12-27T10:00:00.000Z" } },
    operation: "Format date",
    parameters: { field: "payload.date", format: "iso" },
  });
  assert.equal(result.items[0].dateTimeResult, "2026-12-27T10:00:00.000Z");
  assert.equal(result.dataNode.operation, "Format date");
});

test("Date & Time adds bounded units and compares dates", () => {
  const added = executeWorkflowDateTimeNode({
    context: { items: [{ date: "2026-12-27T00:00:00.000Z" }] },
    operation: "Add time",
    parameters: { field: "date", amount: 2, unit: "days" },
  });
  assert.equal(added.items[0].dateTimeResult, "2026-12-29T00:00:00.000Z");
  const compared = executeWorkflowDateTimeNode({
    context: { items: [{ start: "2026-12-27T00:00:00.000Z", end: "2026-12-28T00:00:00.000Z" }] },
    operation: "Compare dates",
    parameters: { fieldA: "start", fieldB: "end" },
  });
  assert.deepEqual(compared.items[0].dateTimeResult, { comparison: "after", differenceMs: 86_400_000 });
});

test("Date & Time rejects invalid dates, units and operations", () => {
  assert.throws(() => executeWorkflowDateTimeNode({ context: { payload: { date: "not-a-date" } }, parameters: { field: "payload.date" } }), /could not parse/);
  assert.throws(() => executeWorkflowDateTimeNode({ context: { payload: { date: "2026-12-27" } }, operation: "Add time", parameters: { field: "payload.date", amount: 1, unit: "months" } }), /supported unit/);
  assert.throws(() => executeWorkflowDateTimeNode({ context: { payload: { date: "2026-12-27" } }, operation: "Unknown" }), /Unsupported Date & Time operation/);
});

test("Filter evaluates each item and supports comparison operators", () => {
  const rows = { items: [{ status: "active", amount: 10 }, { status: "pending", amount: 20 }, { status: "active", amount: 30 }] };
  assert.deepEqual(filterWorkflowItems({ context: rows, parameters: { field: "status", operator: "equals", value: "active" } }).items, [rows.items[0], rows.items[2]]);
  assert.deepEqual(filterWorkflowItems({ context: rows, parameters: { field: "amount", operator: "greater_than", value: 15 } }).items, [rows.items[1], rows.items[2]]);
  assert.deepEqual(filterWorkflowItems({ context: rows, parameters: { field: "status", operator: "contains", value: "PEND" } }).items, [rows.items[1]]);
  assert.deepEqual(filterWorkflowItems({ context: rows, parameters: { field: "payload.status", operator: "equals", value: "active" } }).items, [rows.items[0], rows.items[2]]);
  assert.throws(() => filterWorkflowItems({ context: rows, parameters: { field: "status", operator: "unknown" } }), /Unsupported Filter operator/);
});

test("Sort orders values ascending and descending with stable ties", () => {
  assert.deepEqual(executeWorkflowDataNode({ type: "Sort", context, parameters: { field: "id" } }).items.map(x => x.id), [1, 2, 3]);
  assert.deepEqual(executeWorkflowDataNode({ type: "Sort", context, parameters: { field: "name", direction: "desc" } }).items.map(x => x.name), ["c", "b", "a"]);
  const tied = { items: [{ rank: 1, id: "first" }, { rank: 1, id: "second" }] };
  assert.deepEqual(executeWorkflowDataNode({ type: "Sort", context: tied, parameters: { field: "rank" } }).items.map(x => x.id), ["first", "second"]);
});

test("Limit validates and truncates the item list", () => {
  assert.deepEqual(executeWorkflowDataNode({ type: "Limit", context, parameters: { limit: 2 } }).items.map(x => x.id), [3, 1]);
  assert.deepEqual(executeWorkflowDataNode({ type: "Limit", context, parameters: { limit: 0 } }).items, []);
  assert.throws(() => executeWorkflowDataNode({ type: "Limit", context, parameters: { limit: -1 } }), /between 0 and 5,000/);
  assert.throws(() => executeWorkflowDataNode({ type: "Limit", context, parameters: { limit: 1.5 } }), /whole number/);
});

test("Aggregate collects all items or a selected field into one result", () => {
  const all = executeWorkflowDataNode({ type: "Aggregate", context });
  assert.equal(all.items.length, 1);
  assert.equal(all.items[0].count, 3);
  assert.deepEqual(all.items[0].items, context.items);
  const names = executeWorkflowDataNode({ type: "Aggregate", context, parameters: { field: "name" } });
  assert.deepEqual(names.items[0].items, ["c", "a", "b"]);
});

test("Split Out expands array fields and preserves parent fields", () => {
  const result = executeWorkflowDataNode({
    type: "Split Out",
    context: { items: [{ orderId: "o1", lines: [{ sku: "A", qty: 2 }, { sku: "B", qty: 1 }] }] },
    parameters: { field: "lines" },
  });
  assert.deepEqual(result.items, [{ orderId: "o1", lines: [{ sku: "A", qty: 2 }, { sku: "B", qty: 1 }], sku: "A", qty: 2 }, { orderId: "o1", lines: [{ sku: "A", qty: 2 }, { sku: "B", qty: 1 }], sku: "B", qty: 1 }]);
  assert.throws(() => executeWorkflowDataNode({ type: "Split Out", context: { items: [{ lines: "not-array" }] }, parameters: { field: "lines" } }), /must contain an array/);
});

test("Remove Duplicates supports structural equality and a selected key", () => {
  const duplicateObjects = { items: [{ a: 1, b: 2 }, { b: 2, a: 1 }, { a: 3 }] };
  assert.deepEqual(executeWorkflowDataNode({ type: "Remove Duplicates", context: duplicateObjects }).items, [{ a: 1, b: 2 }, { a: 3 }]);
  const byEmail = { items: [{ email: "a@example.com", id: 1 }, { email: "a@example.com", id: 2 }, { email: "b@example.com", id: 3 }] };
  assert.deepEqual(executeWorkflowDataNode({ type: "Remove Duplicates", context: byEmail, parameters: { field: "email" } }).items.map(x => x.id), [1, 3]);
});

test("reads nested field paths and accepts upstream item outputs", () => {
  const fromParent = executeWorkflowDataNode({
    type: "Sort",
    context: { source: "parent" },
    inputItems: [{ data: { context: { items: [{ meta: { score: 9 } }, { meta: { score: 2 } }] } } }],
    parameters: { field: "meta.score" },
  });
  assert.deepEqual(fromParent.items.map(item => item.meta.score), [2, 9]);
});

test("keeps the original context immutable and returns execution counts", () => {
  const original = { items: [{ id: 1 }, { id: 1 }, { id: 2 }], marker: "unchanged" };
  const result = executeWorkflowDataNode({ type: "Remove Duplicates", context: original, parameters: { field: "id" } });
  assert.deepEqual(original.items, [{ id: 1 }, { id: 1 }, { id: 2 }]);
  assert.deepEqual(result.dataNode, { type: "Remove Duplicates", inputCount: 3, outputCount: 2 });
  assert.equal(result.context.marker, "unchanged");
});

test("supports payload arrays and enforces item and parameter limits", () => {
  assert.deepEqual(executeWorkflowDataNode({ type: "Limit", context: { payload: [1, 2, 3] }, parameters: { limit: 2 } }).items, [1, 2]);
  assert.deepEqual(executeWorkflowDataNode({ type: "Limit", context: { payload: { items: [1, 2, 3] } }, parameters: { limit: 2 } }).items, [1, 2]);
  assert.throws(() => executeWorkflowDataNode({ type: "Sort", context, parameters: "{" }), /valid JSON/);
  assert.throws(() => executeWorkflowDataNode({ type: "Sort", context, parameters: { field: "constructor.prototype" } }), /Prototype properties/);
  assert.throws(() => executeWorkflowDataNode({ type: "Sort", context: { items: Array.from({ length: 5001 }, (_, id) => id) } }), /5,000 items/);
});
