import test from "node:test";
import assert from "node:assert/strict";
import { executeWorkflowDataNode, executeWorkflowDateTimeNode, executeWorkflowFileNode, executeWorkflowLoopNode, executeWorkflowMergeNode, filterWorkflowItems } from "../workflow-data-nodes.js";

const context = { items: [{ id: 3, name: "c" }, { id: 1, name: "a" }, { id: 2, name: "b" }] };

test("Convert to File serializes JSON into a bounded base64 file object", () => {
  const result = executeWorkflowFileNode({
    type: "Convert to File",
    context: { payload: { name: "Asha", active: true } },
    operation: "Convert JSON to file",
    parameters: { sourceField: "payload", fileName: "../unsafe.json", indent: 2 },
  });
  const file = result.items[0].file;
  assert.equal(file.fileName, ".._unsafe.json");
  assert.equal(file.mimeType, "application/json");
  assert.deepEqual(JSON.parse(Buffer.from(file.base64, "base64").toString("utf8")), { name: "Asha", active: true });
  assert.equal(file.sizeBytes, Buffer.from(file.base64, "base64").byteLength);
});

test("Extract from File reads text and JSON data", () => {
  const jsonText = JSON.stringify({ orderId: "O-1", total: 42 });
  const jsonFile = { fileName: "order.json", mimeType: "application/json", base64: Buffer.from(jsonText).toString("base64") };
  const data = executeWorkflowFileNode({
    type: "Extract from File",
    context: { payload: { file: jsonFile } },
    operation: "Extract data",
    parameters: { fileField: "payload.file" },
  });
  assert.deepEqual(data.items[0].extractedData, { orderId: "O-1", total: 42 });
  const text = executeWorkflowFileNode({
    type: "Extract from File",
    context: { items: [{ file: { content: "plain text" } }] },
    operation: "Extract text",
    parameters: { fileField: "file" },
  });
  assert.equal(text.items[0].extractedText, "plain text");
});

test("File nodes reject malformed base64, malformed JSON and oversized files", () => {
  assert.throws(() => executeWorkflowFileNode({
    type: "Extract from File",
    context: { items: [{ file: { base64: "not base64!" } }] },
    operation: "Extract text",
    parameters: { fileField: "file" },
  }), /base64 content is invalid/);
  assert.throws(() => executeWorkflowFileNode({
    type: "Extract from File",
    context: { items: [{ file: { fileName: "bad.json", mimeType: "application/json", content: "{" } }] },
    operation: "Extract data",
    parameters: { fileField: "file" },
  }), /could not parse the JSON/);
  assert.throws(() => executeWorkflowFileNode({
    type: "Convert to File",
    context: { payload: "x".repeat(1_000_001) },
    operation: "Convert JSON to file",
    parameters: { sourceField: "payload" },
  }), /1 MB limit/);
});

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


test("Loop Over Items iterates every item, applies mappings and exposes stable batch metadata", () => {
  const result = executeWorkflowLoopNode({
    context: { items: [{ id: 3, name: "c" }, { id: 1, name: "a" }, { id: 2, name: "b" }] },
    parameters: { batchSize: 2, mapping: { label: "Item {{name}}", active: true } },
  });
  assert.equal(result.loop.completed, true);
  assert.equal(result.loop.iterations, 2);
  assert.equal(result.loop.itemIterations, 3);
  assert.equal(result.loop.batchCount, 2);
  assert.deepEqual(result.batches.map(batch => batch.length), [2, 1]);
  assert.deepEqual(result.items.map(item => item.label), ["Item c", "Item a", "Item b"]);
  assert.deepEqual(result.items.map(item => item.loop.iteration), [1, 1, 2]);
  assert.deepEqual(result.items.map(item => item.loop.itemIteration), [1, 2, 3]);
  assert.deepEqual(result.items.map(item => item.loop.batchIndex), [0, 0, 1]);
  assert.equal(result.items[0].loop.isFirst, true);
  assert.equal(result.items[2].loop.isLast, true);
});

test("Loop Over Items rejects invalid batch limits and excessive iteration counts", () => {
  assert.throws(() => executeWorkflowLoopNode({ context, parameters: { batchSize: 0 } }), /batchSize/);
  assert.throws(() => executeWorkflowLoopNode({ context, parameters: { maxIterations: 2 } }), /exceeds maxIterations/);
  assert.throws(() => executeWorkflowLoopNode({ context, parameters: { maxIterations: 5_001 } }), /maxIterations/);
});


test("Merge append preserves branch order and flattens parent item collections", () => {
  const result = executeWorkflowMergeNode({
    context: { source: "parallel branches" },
    inputItems: [
      { node: "left", data: { items: [{ id: 1 }, { id: 2 }] } },
      { node: "right", data: { context: { items: [{ id: 3 }] } } },
    ],
    parameters: { mode: "append" },
  });
  assert.deepEqual(result.items, [{ id: 1 }, { id: 2 }, { id: 3 }]);
  assert.deepEqual(result.merge.inputItemCounts, [2, 1]);
  assert.equal(result.merge.outputCount, 3);
  const withEmptyBranch = executeWorkflowMergeNode({ inputItems: [{ data: { items: [] } }, { data: { items: [{ id: 4 }] } }] });
  assert.deepEqual(withEmptyBranch.items, [{ id: 4 }]);
});

test("Merge combineByPosition merges objects and applies conflict resolution", () => {
  const inputItems = [
    { data: { items: [{ id: 1, name: "Ada" }, { id: 2, name: "Lin" }] } },
    { data: { items: [{ score: 90, name: "Ada from right" }, { score: 95 }] } },
  ];
  const preferLast = executeWorkflowMergeNode({ inputItems, parameters: { mode: "combineByPosition" } });
  assert.deepEqual(preferLast.items, [
    { id: 1, name: "Ada from right", score: 90 },
    { id: 2, name: "Lin", score: 95 },
  ]);
  const preferFirst = executeWorkflowMergeNode({ inputItems, parameters: { mode: "combineByPosition", conflictResolution: "preferInput1" } });
  assert.equal(preferFirst.items[0].name, "Ada");
});

test("Merge chooseBranch selects a one-based connected input", () => {
  const result = executeWorkflowMergeNode({
    inputItems: [
      { data: { items: [{ id: 1 }] } },
      { data: { items: [{ id: 2 }, { id: 3 }] } },
    ],
    parameters: { mode: "chooseBranch", inputIndex: 2 },
  });
  assert.deepEqual(result.items, [{ id: 2 }, { id: 3 }]);
});

test("Merge combineByFields supports inner, left and outer joins", () => {
  const inputItems = [
    { data: { items: [{ id: 1, left: "a" }, { id: 2, left: "b" }] } },
    { data: { items: [{ id: 2, right: "B" }, { id: 3, right: "C" }] } },
  ];
  const inner = executeWorkflowMergeNode({ inputItems, parameters: { mode: "combineByFields", fields: ["id"] } });
  assert.deepEqual(inner.items, [{ id: 2, left: "b", right: "B" }]);
  const left = executeWorkflowMergeNode({ inputItems, parameters: { mode: "combineByFields", fields: "id", joinMode: "left" } });
  assert.deepEqual(left.items, [{ id: 1, left: "a" }, { id: 2, left: "b", right: "B" }]);
  const outer = executeWorkflowMergeNode({ inputItems, parameters: { mode: "combineByFields", fields: ["id"], joinMode: "outer" } });
  assert.deepEqual(outer.items, [{ id: 1, left: "a" }, { id: 2, left: "b", right: "B" }, { id: 3, right: "C" }]);
});

test("Merge matching fields never joins items with missing keys", () => {
  const inputItems = [
    { data: { items: [{ left: "unkeyed" }, { id: 1, left: "match" }] } },
    { data: { items: [{ right: "unkeyed" }, { id: 1, right: "match" }] } },
  ];
  const inner = executeWorkflowMergeNode({ inputItems, parameters: { mode: "combineByFields", fields: ["id"] } });
  assert.deepEqual(inner.items, [{ id: 1, left: "match", right: "match" }]);
  const outer = executeWorkflowMergeNode({ inputItems, parameters: { mode: "combineByFields", fields: ["id"], joinMode: "outer" } });
  assert.deepEqual(outer.items, [{ left: "unkeyed" }, { id: 1, left: "match", right: "match" }, { right: "unkeyed" }]);
});

test("Merge rejects invalid inputs, field paths and output limits", () => {
  assert.throws(() => executeWorkflowMergeNode({ inputItems: [{ data: { items: [] } }] }), /at least two/);
  const inputItems = [{ data: { items: [{ id: 1 }] } }, { data: { items: [{ id: 2 }] } }];
  assert.throws(() => executeWorkflowMergeNode({ inputItems, parameters: { mode: "combineByFields" } }), /matching field paths/);
  assert.throws(() => executeWorkflowMergeNode({ inputItems, parameters: { mode: "combineByFields", fields: ["__proto__"] } }), /Prototype properties/);
  assert.throws(() => executeWorkflowMergeNode({ inputItems, parameters: { mode: "chooseBranch", inputIndex: 3 } }), /connected input/);
  assert.throws(() => executeWorkflowMergeNode({ inputItems, parameters: { mode: "append", maxItems: 1 } }), /exceeds maxItems/);
  const unsafe = JSON.parse('{"__proto__":{"polluted":true}}');
  assert.throws(() => executeWorkflowMergeNode({ inputItems: [{ data: { items: [unsafe] } }, { data: { items: [] } }], parameters: { mode: "combineByPosition" } }), /prototype properties/);
});
