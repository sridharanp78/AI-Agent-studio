const MAX_MAPPING_LENGTH = 10_000;
const MAX_MAPPING_DEPTH = 12;
const MAX_MAPPING_ENTRIES = 500;
const FORBIDDEN_KEYS = new Set(["__proto__", "prototype", "constructor"]);

function parseMapping(raw) {
  if (raw === undefined || raw === null || raw === "") return {};
  if (typeof raw === "string") {
    if (raw.length > MAX_MAPPING_LENGTH) throw new Error("Transform mapping exceeds 10 KB.");
    try { raw = JSON.parse(raw); }
    catch { throw new Error("Transform mapping must be valid JSON."); }
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Transform mapping must be a JSON object.");
  }
  if (JSON.stringify(raw).length > MAX_MAPPING_LENGTH) {
    throw new Error("Transform mapping exceeds 10 KB.");
  }
  return raw;
}

function pathSegments(path) {
  if (typeof path !== "string" || !/^[\w$]+(?:\.(?:[\w$]+)|\[\d+\])*$/.test(path)) {
    throw new Error("Transform expressions must use a valid context path.");
  }
  const segments = path.replace(/\[(\d+)\]/g, ".$1").split(".");
  if (segments.some(segment => FORBIDDEN_KEYS.has(segment))) {
    throw new Error("Transform expressions cannot access prototype properties.");
  }
  return segments;
}

function lookupPath(context, path) {
  let value = context;
  for (const segment of pathSegments(path)) {
    if (value === null || value === undefined || !Object.prototype.hasOwnProperty.call(Object(value), segment)) {
      return undefined;
    }
    value = value[segment];
  }
  return value;
}

function resolveValue(value, context, depth, budget) {
  if (depth > MAX_MAPPING_DEPTH) throw new Error("Transform mapping is nested too deeply.");
  if (typeof value === "string") {
    const exact = value.match(/^\{\{\s*([\w.$\[\]]+)\s*\}\}$/);
    if (exact) return lookupPath(context, exact[1]) ?? null;
    return value.replace(/\{\{\s*([\w.$\[\]]+)\s*\}\}/g, (_, path) => {
      const found = lookupPath(context, path);
      return found === undefined || found === null
        ? ""
        : typeof found === "object" ? JSON.stringify(found) : String(found);
    });
  }
  if (Array.isArray(value)) {
    budget.count += value.length;
    if (budget.count > MAX_MAPPING_ENTRIES) throw new Error("Transform mapping contains too many values.");
    return value.map(item => resolveValue(item, context, depth + 1, budget));
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value);
    budget.count += entries.length;
    if (budget.count > MAX_MAPPING_ENTRIES) throw new Error("Transform mapping contains too many values.");
    const result = {};
    for (const [key, child] of entries) {
      if (FORBIDDEN_KEYS.has(key)) throw new Error("Transform mapping contains a forbidden field name.");
      result[key] = resolveValue(child, context, depth + 1, budget);
    }
    return result;
  }
  return value;
}

/**
 * Maps workflow context fields using JSON values and {{context.path}} expressions.
 * Exact expressions preserve their original JSON type; embedded expressions render as text.
 */
export function transformWorkflowContext({ mapping, context = {} } = {}) {
  const source = context && typeof context === "object" && !Array.isArray(context) ? context : {};
  const parsed = parseMapping(mapping);
  const entries = Object.entries(parsed);
  if (entries.length > 100) throw new Error("Transform mapping supports at most 100 output fields.");
  const budget = { count: entries.length };
  const result = {};
  for (const [key, value] of entries) {
    if (FORBIDDEN_KEYS.has(key)) throw new Error("Transform mapping contains a forbidden field name.");
    if (!key.trim() || key.length > 100) throw new Error("Transform output field names must contain 1 to 100 characters.");
    result[key] = resolveValue(value, source, 0, budget);
  }
  return { ...source, ...result };
}
