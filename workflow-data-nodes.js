import { transformWorkflowContext } from "./workflow-transform.js";

const MAX_ITEMS = 5_000;
const FORBIDDEN = new Set(["__proto__", "prototype", "constructor"]);

function parseOptions(raw) {
  if (raw === undefined || raw === null || raw === "") return {};
  if (typeof raw === "string") {
    if (raw.length > 10_000) throw new Error("Data-node parameters exceed 10 KB.");
    try { raw = JSON.parse(raw); } catch { throw new Error("Data-node parameters must be valid JSON."); }
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Data-node parameters must be a JSON object.");
  if (JSON.stringify(raw).length > 10_000) throw new Error("Data-node parameters exceed 10 KB.");
  return raw;
}

function readPath(value, path) {
  if (!path) return value;
  if (typeof path !== "string" || path.length > 200 || !/^[\w$]+(?:\.(?:[\w$]+)|\[\d+\])*$/.test(path)) {
    throw new Error("Choose a valid field path.");
  }
  const parts = path.replace(/\[(\d+)\]/g, ".$1").split(".");
  if (parts.some(part => FORBIDDEN.has(part))) throw new Error("Prototype properties cannot be accessed.");
  let current = value;
  for (const part of parts) {
    if (current === null || current === undefined || !Object.prototype.hasOwnProperty.call(Object(current), part)) return undefined;
    current = current[part];
  }
  return current;
}

function getItems(context, inputItems) {
  if (Array.isArray(context.items)) return context.items.slice();
  if (Array.isArray(context.payload)) return context.payload.slice();
  if (Array.isArray(context.payload?.items)) return context.payload.items.slice();
  if (Array.isArray(context.payload?.data)) return context.payload.data.slice();
  if (inputItems.length === 1 && Array.isArray(inputItems[0].data?.items)) return inputItems[0].data.items.slice();
  if (inputItems.length === 1 && Array.isArray(inputItems[0].data?.context?.items)) return inputItems[0].data.context.items.slice();
  if (inputItems.length === 1 && Array.isArray(inputItems[0].data?.context?.payload)) return inputItems[0].data.context.payload.slice();
  if (inputItems.length === 1 && Array.isArray(inputItems[0].data?.context?.payload?.items)) return inputItems[0].data.context.payload.items.slice();
  if (inputItems.length === 1 && Array.isArray(inputItems[0].data?.context?.payload?.data)) return inputItems[0].data.context.payload.data.slice();
  if (inputItems.length && inputItems.every(item => item.data && typeof item.data === "object")) {
    return inputItems.map(item => item.data.context && typeof item.data.context === "object" ? item.data.context : item.data);
  }
  return [context];
}

function compareValues(a, b) {
  if (a === b) return 0;
  if (a === null || a === undefined) return 1;
  if (b === null || b === undefined) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "string" && typeof b === "string") return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

function stableKey(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(stableKey).join(",") + "]";
  return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + stableKey(value[key])).join(",") + "}";
}

function matchesFilter(actual, operator, expected) {
  if (operator === "exists") return actual !== undefined && actual !== null;
  if (operator === "is_empty") return actual === undefined || actual === null || actual === "" || (Array.isArray(actual) && actual.length === 0) || (actual && typeof actual === "object" && Object.keys(actual).length === 0);
  if (operator === "is_true") return actual === true || actual === 1 || String(actual).toLowerCase() === "true";
  if (operator === "is_false") return actual === false || actual === 0 || String(actual).toLowerCase() === "false";
  if (operator === "equals") return actual !== undefined && actual !== null && String(actual) === String(expected);
  if (operator === "not_equals") return actual !== undefined && actual !== null && String(actual) !== String(expected);
  if (operator === "contains") return Array.isArray(actual) ? actual.some(value => String(value).toLowerCase() === String(expected).toLowerCase()) : actual !== undefined && String(actual).toLowerCase().includes(String(expected).toLowerCase());
  if (operator === "starts_with") return actual !== undefined && String(actual).toLowerCase().startsWith(String(expected).toLowerCase());
  if (operator === "ends_with") return actual !== undefined && String(actual).toLowerCase().endsWith(String(expected).toLowerCase());
  if (operator === "greater_than" || operator === "less_than") {
    const left = Number(actual), right = Number(expected);
    if (!Number.isFinite(left) || !Number.isFinite(right)) return false;
    return operator === "greater_than" ? left > right : left < right;
  }
  throw new Error("Unsupported Filter operator: " + operator + ".");
}

function readFlexiblePath(item, field) {
  let value = readPath(item, field);
  if (value === undefined && field.startsWith("payload.")) value = readPath(item, field.slice(8));
  return value;
}

function parseDate(value, field) {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error("Date & Time could not parse the configured date field: " + field + ".");
  return date;
}

export function executeWorkflowFileNode({ type, context = {}, inputItems = [], parameters, operation } = {}) {
  const options = parseOptions(parameters);
  const items = getItems(context, inputItems);
  if (items.length > MAX_ITEMS) throw new Error("File nodes support at most 5,000 items per execution.");
  const maxBytes = 1_000_000;
  const results = items.map(item => {
    if (type === "Convert to File") {
      const field = String(options.sourceField || "payload");
      const sourceValue = readFlexiblePath(item, field);
      const value = sourceValue === undefined ? item : sourceValue;
      const jsonMode = operation === "Convert JSON to file";
      const content = jsonMode ? JSON.stringify(value, null, Number.isInteger(options.indent) ? Math.min(4, Math.max(0, options.indent)) : 2) : String(value ?? "");
      const bytes = Buffer.from(content, "utf8");
      if (bytes.byteLength > maxBytes) throw new Error("Converted file exceeds the 1 MB limit.");
      const fileName = safeFileName(options.fileName || (jsonMode ? "workflow-output.json" : "workflow-output.txt"));
      const mimeType = safeString(options.mimeType || (jsonMode ? "application/json" : "text/plain"), 100);
      return { ...item, file: { fileName, mimeType, encoding: "base64", base64: bytes.toString("base64"), sizeBytes: bytes.byteLength } };
    }
    if (type === "Extract from File") {
      const field = String(options.fileField || "payload.file");
      const file = readFlexiblePath(item, field) ?? item.file;
      if (!file || typeof file !== "object") throw new Error("Extract from File requires a file object with base64 or content.");
      let bytes;
      if (typeof file.base64 === "string") {
        if (file.base64.length > Math.ceil(maxBytes * 4 / 3) + 8) throw new Error("Input file exceeds the 1 MB limit.");
        if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(file.base64)) throw new Error("File base64 content is invalid.");
        bytes = Buffer.from(file.base64, "base64");
      } else if (typeof file.content === "string") {
        bytes = Buffer.from(file.content, "utf8");
      } else {
        throw new Error("File object must contain base64 or text content.");
      }
      if (bytes.byteLength > maxBytes) throw new Error("Input file exceeds the 1 MB limit.");
      const text = bytes.toString("utf8");
      if (operation === "Extract text") return { ...item, extractedText: text };
      if (operation === "Extract data") {
        const mimeType = String(file.mimeType || options.mimeType || "");
        if (options.format === "json" || mimeType.includes("json") || file.fileName?.toLowerCase().endsWith(".json")) {
          try { return { ...item, extractedData: JSON.parse(text) }; }
          catch { throw new Error("Extract from File could not parse the JSON content."); }
        }
        return { ...item, extractedData: text };
      }
      throw new Error("Unsupported Extract from File operation: " + operation + ".");
    }
    throw new Error("Unsupported file node: " + type + ".");
  });
  return { ...context, items: results, context: { ...context, items: results }, dataNode: { type, operation, inputCount: items.length, outputCount: results.length }, detail: operation + " processed " + results.length + " file item(s)." };
}

function safeFileName(value) {
  const name = String(value || "workflow-output.txt").replace(/[\/\\]/g, "_").replace(/[\x00-\x1f]/g, "_").trim().slice(0, 120);
  return name || "workflow-output.txt";
}

function safeString(value, max) {
  return String(value ?? "").slice(0, max);
}

export function executeWorkflowDateTimeNode({ context = {}, inputItems = [], parameters, operation = "Format date" } = {}) {
  const options = parseOptions(parameters);
  const items = getItems(context, inputItems);
  if (items.length > MAX_ITEMS) throw new Error("Date & Time supports at most 5,000 items per execution.");
  const results = items.map(item => {
    if (operation === "Format date") {
      const field = String(options.field || "payload.date");
      const date = parseDate(readFlexiblePath(item, field), field);
      const format = String(options.format || "iso").toLowerCase();
      let value;
      if (format === "iso") value = date.toISOString();
      else if (format === "date") value = new Intl.DateTimeFormat(options.locale || "en-US", { dateStyle: "medium", timeZone: options.timeZone || "UTC" }).format(date);
      else if (format === "time") value = new Intl.DateTimeFormat(options.locale || "en-US", { timeStyle: "medium", timeZone: options.timeZone || "UTC" }).format(date);
      else if (format === "datetime") value = new Intl.DateTimeFormat(options.locale || "en-US", { dateStyle: "medium", timeStyle: "short", timeZone: options.timeZone || "UTC" }).format(date);
      else throw new Error("Date format must be iso, date, time, or datetime.");
      return { ...item, dateTimeResult: value };
    }
    if (operation === "Add time") {
      const field = String(options.field || "payload.date");
      const date = parseDate(readFlexiblePath(item, field), field);
      const amount = Number(options.amount ?? 1);
      const unit = String(options.unit || "days").toLowerCase();
      const multipliers = { milliseconds: 1, seconds: 1000, minutes: 60_000, hours: 3_600_000, days: 86_400_000 };
      if (!Number.isFinite(amount) || Math.abs(amount) > 1_000_000 || !Object.prototype.hasOwnProperty.call(multipliers, unit)) {
        throw new Error("Add time requires a finite amount and a supported unit (milliseconds, seconds, minutes, hours, days).");
      }
      const result = new Date(date.getTime() + amount * multipliers[unit]);
      if (!Number.isFinite(result.getTime())) throw new Error("Add time produced an invalid date.");
      return { ...item, dateTimeResult: result.toISOString() };
    }
    if (operation === "Compare dates") {
      const fieldA = String(options.fieldA || "payload.startDate");
      const fieldB = String(options.fieldB || "payload.endDate");
      const first = parseDate(readFlexiblePath(item, fieldA), fieldA);
      const second = parseDate(readFlexiblePath(item, fieldB), fieldB);
      const differenceMs = second.getTime() - first.getTime();
      return { ...item, dateTimeResult: { comparison: differenceMs < 0 ? "before" : differenceMs > 0 ? "after" : "equal", differenceMs } };
    }
    throw new Error("Unsupported Date & Time operation: " + operation + ".");
  });
  return { ...context, items: results, context: { ...context, items: results }, dataNode: { type: "Date & Time", operation, inputCount: items.length, outputCount: results.length }, detail: operation + " processed " + results.length + " item(s)." };
}

export function filterWorkflowItems({ context = {}, inputItems = [], parameters } = {}) {
  const options = parseOptions(parameters);
  const field = String(options.field || "payload.status");
  const operator = String(options.operator || "equals");
  const expected = options.value ?? options.expected ?? "";
  const items = getItems(context, inputItems);
  if (items.length > MAX_ITEMS) throw new Error("Data nodes support at most 5,000 items per execution.");
  const filtered = items.filter(item => { let actual = readPath(item, field); if (actual === undefined && field.startsWith("payload.")) actual = readPath(item, field.slice(8)); return matchesFilter(actual, operator, expected); });
  return { ...context, items: filtered, context: { ...context, items: filtered }, dataNode: { type: "Filter", inputCount: items.length, outputCount: filtered.length }, detail: "Filter kept " + filtered.length + " of " + items.length + " items using " + field + " " + operator + "." };
}

export function executeWorkflowDataNode({ type, context = {}, inputItems = [], parameters } = {}) {
  const options = parseOptions(parameters);
  const items = getItems(context, inputItems);
  if (items.length > MAX_ITEMS) throw new Error("Data nodes support at most 5,000 items per execution.");
  let result = items;
  let detail = "";

  if (type === "Sort") {
    const field = String(options.field || options.sortField || "id");
    const direction = String(options.direction || options.order || "asc").toLowerCase();
    if (!["asc", "desc"].includes(direction)) throw new Error("Sort direction must be asc or desc.");
    result = items.map((item, index) => ({ item, index, value: readPath(item, field) }))
      .sort((a, b) => compareValues(a.value, b.value) * (direction === "desc" ? -1 : 1) || a.index - b.index)
      .map(entry => entry.item);
    detail = "Sorted " + result.length + " items by " + field + " (" + direction + ").";
  } else if (type === "Limit") {
    const raw = options.limit ?? options.maxItems ?? 10;
    const limit = Number(raw);
    if (!Number.isInteger(limit) || limit < 0 || limit > MAX_ITEMS) throw new Error("Limit must be a whole number between 0 and 5,000.");
    result = items.slice(0, limit);
    detail = "Passed " + result.length + " of " + items.length + " items.";
  } else if (type === "Aggregate") {
    const field = options.field ? String(options.field) : "";
    const values = field ? items.map(item => readPath(item, field)) : items;
    result = [{ items: values, count: values.length, ...(field ? { field } : {}) }];
    detail = "Aggregated " + values.length + " items into one result.";
  } else if (type === "Split Out") {
    const field = String(options.field || options.arrayField || "items");
    result = [];
    for (const item of items) {
      const values = readPath(item, field);
      if (!Array.isArray(values)) throw new Error("Split Out field " + field + " must contain an array.");
      if (result.length + values.length > MAX_ITEMS) throw new Error("Split Out would exceed 5,000 items.");
      for (const value of values) result.push(value && typeof value === "object" && !Array.isArray(value) ? { ...item, ...value } : { ...item, value });
    }
    detail = "Split " + field + " into " + result.length + " items.";
  } else if (type === "Remove Duplicates") {
    const field = options.field ? String(options.field) : "";
    const seen = new Set();
    result = items.filter(item => {
      const value = field ? readPath(item, field) : item;
      const key = stableKey(value);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    detail = "Removed " + (items.length - result.length) + " duplicate items.";
  } else {
    throw new Error("Unsupported data node: " + type + ".");
  }

  return { ...context, items: result, context: { ...context, items: result }, dataNode: { type, inputCount: items.length, outputCount: result.length }, detail };
}


/**
 * Executes a bounded Loop Over Items pass. Each source item is processed independently,
 * optional field mappings run against that item's context, and stable loop metadata is
 * attached so downstream nodes can distinguish iteration and batch boundaries.
 */
export function executeWorkflowLoopNode({ context = {}, inputItems = [], parameters } = {}) {
  const options = parseOptions(parameters);
  const sourceItems = getItems(context, inputItems);
  const maxIterations = Number(options.maxIterations ?? MAX_ITEMS);
  const batchSize = Number(options.batchSize ?? 1);
  if (!Number.isInteger(maxIterations) || maxIterations < 1 || maxIterations > MAX_ITEMS) {
    throw new Error("Loop Over Items maxIterations must be a whole number between 1 and 5,000.");
  }
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 1_000) {
    throw new Error("Loop Over Items batchSize must be a whole number between 1 and 1,000.");
  }
  if (sourceItems.length > maxIterations) {
    throw new Error("Loop Over Items stopped because the input exceeds maxIterations.");
  }
  const mapping = options.mapping ?? options.itemMapping;
  const results = sourceItems.map((source, index) => {
    const itemContext = source && typeof source === "object" && !Array.isArray(source)
      ? source
      : { value: source };
    const processed = mapping === undefined
      ? { ...itemContext }
      : transformWorkflowContext({ mapping, context: itemContext });
    return {
      ...processed,
      loop: {
        itemIndex: index,
        iteration: Math.floor(index / batchSize) + 1,
        itemIteration: index + 1,
        batchIndex: Math.floor(index / batchSize),
        batchItemIndex: index % batchSize,
        batchSize,
        totalItems: sourceItems.length,
        isFirst: index === 0,
        isLast: index === sourceItems.length - 1,
      },
    };
  });
  const batches = [];
  for (let index = 0; index < results.length; index += batchSize) {
    batches.push(results.slice(index, index + batchSize));
  }
  return {
    ...context,
    items: results,
    batches,
    loop: {
      completed: true,
      totalItems: sourceItems.length,
      iterations: batches.length,
      itemIterations: sourceItems.length,
      batchSize,
      batchCount: batches.length,
      maxIterations,
    },
    context: { ...context, items: results },
    dataNode: {
      type: "Loop Over Items",
      inputCount: sourceItems.length,
      outputCount: results.length,
      iterations: batches.length,
      itemIterations: sourceItems.length,
      batchCount: batches.length,
    },
    detail: "Loop prepared " + results.length + " item(s) across " + batches.length + " batch iteration(s).",
  };
}


function extractMergeInputItems(data) {
  if (Array.isArray(data?.context?.items)) return data.context.items.slice();
  if (Array.isArray(data?.context?.payload?.items)) return data.context.payload.items.slice();
  if (Array.isArray(data?.context?.payload?.data)) return data.context.payload.data.slice();
  if (Array.isArray(data?.context?.payload)) return data.context.payload.slice();
  if (Array.isArray(data?.items)) return data.items.slice();
  if (Array.isArray(data?.payload?.items)) return data.payload.items.slice();
  if (Array.isArray(data?.payload?.data)) return data.payload.data.slice();
  if (Array.isArray(data?.payload)) return data.payload.slice();
  return [data?.context && typeof data.context === "object" ? data.context : data];
}

function mergeItemObjects(items, conflictResolution = "preferLast") {
  const result = {};
  for (const item of items) {
    const source = item && typeof item === "object" && !Array.isArray(item) ? item : { value: item };
    for (const [key, value] of Object.entries(source)) {
      if (FORBIDDEN.has(key)) throw new Error("Merge cannot copy prototype properties.");
      if (Object.prototype.hasOwnProperty.call(result, key) && conflictResolution === "preferInput1") continue;
      result[key] = value;
    }
  }
  return result;
}

export function executeWorkflowMergeNode({ context = {}, inputItems = [], parameters } = {}) {
  const options = parseOptions(parameters);
  if (inputItems.length < 2) throw new Error("Merge requires at least two connected input branches.");
  const mode = String(options.mode || "append");
  const conflictResolution = String(options.conflictResolution || "preferLast");
  if (!["append", "combineByPosition", "combineByFields", "chooseBranch"].includes(mode)) {
    throw new Error("Merge mode must be append, combineByPosition, combineByFields, or chooseBranch.");
  }
  if (!["preferLast", "preferInput1"].includes(conflictResolution)) {
    throw new Error("Merge conflictResolution must be preferLast or preferInput1.");
  }
  const maxItems = Number(options.maxItems ?? MAX_ITEMS);
  if (!Number.isInteger(maxItems) || maxItems < 1 || maxItems > MAX_ITEMS) {
    throw new Error("Merge maxItems must be a whole number between 1 and 5,000.");
  }
  const inputs = inputItems.map(item => extractMergeInputItems(item.data));
  let items = [];
  if (mode === "append") {
    items = inputs.flat();
  } else if (mode === "chooseBranch") {
    const inputIndex = Number(options.inputIndex ?? options.output ?? 1);
    if (!Number.isInteger(inputIndex) || inputIndex < 1 || inputIndex > inputs.length) {
      throw new Error("Merge chooseBranch inputIndex must identify a connected input (starting at 1).");
    }
    items = inputs[inputIndex - 1].slice();
  } else if (mode === "combineByPosition") {
    const length = Math.max(...inputs.map(input => input.length));
    for (let index = 0; index < length; index++) {
      const values = inputs.map(input => input[index]).filter(value => value !== undefined);
      if (values.length) items.push(mergeItemObjects(values, conflictResolution));
      if (items.length > maxItems) throw new Error("Merge output exceeds maxItems.");
    }
  } else {
    if (inputs.length !== 2) throw new Error("Merge combineByFields currently requires exactly two input branches.");
    const fieldsRaw = options.fields ?? options.matchFields;
    const fields = Array.isArray(fieldsRaw) ? fieldsRaw.map(value => String(value).trim()).filter(Boolean)
      : typeof fieldsRaw === "string" ? fieldsRaw.split(",").map(value => value.trim()).filter(Boolean) : [];
    if (!fields.length || fields.length > 10) throw new Error("Merge combineByFields requires 1–10 matching field paths.");
    const joinMode = String(options.joinMode || "inner");
    if (!["inner", "left", "outer"].includes(joinMode)) throw new Error("Merge joinMode must be inner, left, or outer.");
    const keyFor = item => { const values = fields.map(field => readPath(item, field)); return values.some(value => value === undefined || value === null) ? null : stableKey(values); };
    const rightByKey = new Map();
    inputs[1].forEach((item, index) => {
      const key = keyFor(item);
      if (key === null) return;
      const values = rightByKey.get(key) || [];
      values.push({ item, index });
      rightByKey.set(key, values);
    });
    const matchedRight = new Set();
    for (const left of inputs[0]) {
      const key = keyFor(left);
      const matches = key === null ? [] : rightByKey.get(key) || [];
      if (matches.length) {
        for (const match of matches) {
          matchedRight.add(match.index);
          items.push(mergeItemObjects([left, match.item], conflictResolution));
          if (items.length > maxItems) throw new Error("Merge output exceeds maxItems.");
        }
      } else if (joinMode === "left" || joinMode === "outer") {
        items.push(mergeItemObjects([left], conflictResolution));
      }
    }
    if (joinMode === "outer") {
      inputs[1].forEach((right, index) => {
        if (!matchedRight.has(index)) items.push(mergeItemObjects([right], conflictResolution));
      });
    }
  }
  if (items.length > maxItems) throw new Error("Merge output exceeds maxItems.");
  return {
    ...context,
    items,
    context: { ...context, items },
    merge: { mode, inputCount: inputs.length, inputItemCounts: inputs.map(input => input.length), outputCount: items.length, conflictResolution },
    detail: "Merge " + mode + " combined " + inputs.length + " input branches into " + items.length + " item(s).",
  };
}
