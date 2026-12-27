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
