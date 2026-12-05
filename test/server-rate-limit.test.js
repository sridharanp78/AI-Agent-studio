import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";

const source = await readFile(new URL("../server.js", import.meta.url), "utf8");
const appSource = await readFile(new URL("../app-main.js", import.meta.url), "utf8");

test("API rate-limit tracking has a hard upper bound on client IP entries", () => {
  assert.match(source, /const MAX_RATE_LIMIT_IPS = 10_000;/);
  assert.match(source, /if \(!rate\.has\(ip\) && rate\.size >= MAX_RATE_LIMIT_IPS\) \{/);
  assert.match(source, /const oldestIp = rate\.keys\(\)\.next\(\)\.value;/);
  assert.match(source, /if \(oldestIp !== undefined\) rate\.delete\(oldestIp\);/);
});

test("rate-limit tracking refreshes recently active clients in eviction order", () => {
  assert.match(source, /rate\.delete\(ip\);[\s\S]*?rate\.set\(ip, bucket\);/);
});

test("stale rate-limit entries are periodically pruned", () => {
  assert.match(source, /if \(\+\+rateRequestCount % 256 === 0\) \{/);
  assert.match(source, /now - timestamps\[timestamps\.length - 1\] >= 60_000/);
});

test("rate-limit threshold and rolling one-minute window remain unchanged", () => {
  assert.match(source, /filter\(t => now - t < 60_000\)/);
  assert.match(source, /return bucket\.length > 60;/);
});


test("Wait workflow nodes use a bounded configurable duration and honor execution cancellation", () => {
  assert.match(source, /function waitForWorkflowDelay\(durationMs, signal\)/);
  assert.match(source, /signal\?\.addEventListener\("abort", onAbort, \{ once: true \}\)/);
  assert.match(source, /signal\?\.removeEventListener\("abort", onAbort\)/);
  assert.match(source, /parameters.durationMs!==undefined/);
  assert.match(source, /durationMs<0\|\|durationMs>30000/);
  assert.match(source, /await waitForWorkflowDelay\(durationMs,executionSignal\)/);
  assert.doesNotMatch(source, /type === "No Operation" \|\| type === "Wait"/);
});


test("Wait node supports the editor's amount and unit settings without exceeding the execution budget", () => {
  assert.match(source, /unit=String\(parameters\.unit\|\|"seconds"\)\.toLowerCase\(\)/);
  assert.match(source, /minutes:60000/);
  assert.match(source, /durationMs>30000/);
});


test("Wait node delay resolves after its configured duration", async () => {
  const match = source.match(/function waitForWorkflowDelay\(durationMs, signal\) \{[\s\S]*?\n\}/);
  assert.ok(match, "Wait delay helper should exist");
  const wait = runInNewContext("(" + match[0] + ")", { setTimeout, clearTimeout });
  const started = Date.now();
  await wait(15, new AbortController().signal);
  assert.ok(Date.now() - started >= 5);
});

test("Wait node delay rejects promptly when the workflow is cancelled", async () => {
  const match = source.match(/function waitForWorkflowDelay\(durationMs, signal\) \{[\s\S]*?\n\}/);
  assert.ok(match, "Wait delay helper should exist");
  const wait = runInNewContext("(" + match[0] + ")", { setTimeout, clearTimeout });
  const controller = new AbortController();
  const pending = wait(5000, controller.signal);
  controller.abort(new Error("workflow cancelled"));
  await assert.rejects(pending, /workflow cancelled/);
});


test("incomplete data transformation and loop nodes fail closed instead of reporting success", () => {
  assert.match(source, /"Split Out","Loop"\]\.includes\(type\)\)\s*\{status="blocked"/);
  assert.match(source, /\["Sort","Limit","Remove Duplicates"\]\.includes\(type\)/);
  assert.match(source, /type === "No Operation"\)\s*\{output=\{\.\.\.context,context\}/);
  assert.doesNotMatch(source, /type === "No Operation" \|\| type === "Sort"/);
  assert.match(source, /This node was not run; connect a supported node or wait for its adapter/);
});


test("every visible catalog integration is accepted by the workflow type validator", () => {
  for (const name of ["AWS Bedrock Chat Model","Conversation Memory","Get Weather","Get News","Firebase","Google Docs","Google Drive","Google Contacts","Microsoft Excel 365","Microsoft SQL","Monday.com","MongoDB","OneDrive","Oracle Business Object","Oracle Workflow","Pipedrive","SharePoint","Supabase","WooCommerce"]) assert.ok(source.includes(JSON.stringify(name)), "Missing workflow type: " + name);
});

test("AI model, memory, and agent tool nodes are recognized as attached components", () => {
  assert.match(source, /const aiComponentTypes = \["AWS Bedrock Chat Model", "Conversation Memory", "Get Weather", "Get News"/);
});


test("all catalog node names normalize to a backend-supported workflow type", () => {
  const validatorStart = source.indexOf("const aliases={");
  const validatorEnd = source.indexOf("byId.set(id,normalized)", validatorStart);
  assert.ok(validatorStart >= 0 && validatorEnd > validatorStart, "workflow type validator should exist");
  const validator = source.slice(validatorStart, validatorEnd);
  const aliases = new Map([...validator.matchAll(/"([^"]+)":"([^"]+)"/g)].map(match => [match[1], match[2]]));
  const allowedMatch = validator.match(/if \(!\[([\s\S]*?)\]\.includes\(normalized\.type\)\)/);
  assert.ok(allowedMatch, "backend allowed node type list should exist");
  const allowed = new Set([...allowedMatch[1].matchAll(/"([^"]+)"/g)].map(match => match[1]));
  const catalog = new Set();
  for (const expression of [/data-node=["']([^"']+)["']/g, /data-shared-node-type=["']([^"']+)["']/g]) {
    let match; while ((match = expression.exec(appSource))) catalog.add(match[1]);
  }
  assert.ok(catalog.size > 0, "catalog should expose workflow nodes");
  const missing = [...catalog].filter(name => !allowed.has(aliases.get(name) || name));
  assert.deepEqual(missing, [], "catalog node types missing from backend validator");
});


test("Agent execution details distinguish supported connected chat models from unattached Bedrock and tool components", () => {
  assert.match(source, /Connected OpenAI, Anthropic, and Google Gemini Chat Model components can select the provider and model; AWS Bedrock components and connected tools, memory, retrievers, parsers, and vector stores are not yet invoked/);
});


test("HTTP Request workflow adapter requires allowlisted public HTTPS and pins DNS", () => {
  assert.match(source, /HTTP_REQUEST_ALLOWED_HOSTS/);
  assert.match(source, /endpoint\.protocol!=="https:"/);
  assert.match(source, /addresses\.some\(address=>!isPublicAddress\(address\.address\)\)/);
  assert.match(source, /requestPinnedWorkflowHttp\(endpoint,addresses,method,headers,body,executionSignal\)/);
  assert.match(source, /lookup\(lookupHostname, options, callback\)/);
  assert.match(source, /HTTP Request redirects are disabled/);
});

test("HTTP Request rejects credential-bearing headers and bounds request and response sizes", () => {
  assert.match(source, /"authorization","proxy-authorization"/);
  assert.ok(source.includes('/(auth|token|secret|api[-_]?key)/i.test(name)'));
  assert.match(source, /Object\.keys\(query\)\.length>50/);
  assert.match(source, /endpoint\.href\.length>8192/);
  assert.match(source, /Buffer\.byteLength\(body\)>1024\*1024/);
  assert.match(source, /size > 1024 \* 1024/);
  assert.match(source, /HTTP Request response exceeded the 1 MB limit/);
});

test("HTTP Request node is no longer treated as an unimplemented integration", () => {
  const start = source.indexOf('} else if (type === "HTTP Request")');
  const end = source.indexOf('} else if (["AWS Bedrock Chat Model"', start);
  assert.ok(start >= 0 && end > start);
  assert.doesNotMatch(source.slice(end, end + 800), /"HTTP Request"/);
});


test("pinned HTTP transport uses only the prevalidated DNS addresses", async () => {
  const match = source.match(/async function requestPinnedWorkflowHttp\([\s\S]*?\n\}/);
  assert.ok(match, "pinned HTTP transport helper should exist");
  let captured;
  const fakeHttps = { request(url, options, onResponse) {
    const request = new EventEmitter();
    request.end = body => {
      captured = { url, options, body };
      const response = new EventEmitter();
      response.statusCode = 200; response.headers = { "content-type": "application/json" }; response.complete = true;
      onResponse(response);
      queueMicrotask(() => { response.emit("data", Buffer.from('{"ok":true}')); response.emit("end"); });
    };
    request.destroy = error => request.emit("error", error);
    return request;
  } };
  const transport = runInNewContext("(" + match[0] + ")", { https: fakeHttps, net: { isIP: () => 4 }, AbortSignal, Buffer });
  const result = await transport(new URL("https://api.example.com/data"), [{ address: "93.184.216.34", family: 4 }], "POST", { "content-type": "application/json" }, '{"query":"test"}');
  assert.equal(result.statusCode, 200);
  assert.equal(result.body, '{"ok":true}');
  assert.equal(captured.body, '{"query":"test"}');
  assert.equal(captured.options.method, "POST");
  const lookupResult = await new Promise((resolve, reject) => captured.options.lookup("api.example.com", { all: true }, (error, addresses) => error ? reject(error) : resolve(addresses)));
  assert.deepEqual(JSON.parse(JSON.stringify(lookupResult)), [{ address: "93.184.216.34", family: 4 }]);
  await assert.rejects(new Promise((resolve, reject) => captured.options.lookup("evil.example", { all: true }, error => error ? reject(error) : resolve())), /hostname changed/);
});


test("HTTP Request bearer tokens are read only from hostname-scoped backend environment variables", () => {
  assert.match(source, /tokenEnvName="HTTP_REQUEST_TOKEN_"\+endpoint\.hostname\.toUpperCase\(\)\.replace\(\/\[\^A-Z0-9\]\/g,"_"\)/);
  assert.match(source, /headers\.authorization="Bearer "\+bearerToken/);
  assert.match(source, /bearerToken\.length>4096/);
  assert.match(appSource, /Never put tokens in workflow JSON/);
});


test("workflow array nodes sort, limit, and deduplicate using bounded input arrays", () => {
  assert.match(source, /function runWorkflowArrayOperation\(type, context, parameters\)/);
  assert.match(source, /sourceItems\.length > 5000/);
  assert.match(source, /type === "Limit"/);
  assert.match(source, /type === "Sort"/);
  assert.match(source, /type === "Remove Duplicates"/);
  assert.match(source, /setWorkflowValueAtPath\(nextContext, itemsField, items\)/);
});

test("workflow array nodes reject prototype-polluting paths and invalid sort or limit settings", () => {
  assert.match(source, /\["__proto__", "prototype", "constructor"\]\.includes\(key\)/);
  assert.match(source, /limit < 0 \|\| limit > 1000/);
  assert.match(source, /!\["asc", "desc"\]\.includes\(order\)/);
  assert.match(source, /could not find the dedupeBy field on every item/);
});


test("workflow array operations sort stably, limit items, and deduplicate by key", () => {
  const setMatch = source.match(/function setWorkflowValueAtPath\([\s\S]*?\n\}/);
  const operationMatch = source.match(/function runWorkflowArrayOperation\([\s\S]*?\n\}/);
  assert.ok(setMatch && operationMatch, "workflow array helpers should exist");
  const valueAtPath = (object, path) => String(path || "").replace(/\[(\d+)\]/g, ".$1").split(".").filter(Boolean).reduce((value, key) => value == null ? undefined : value[key], object);
  const setValue = runInNewContext("(" + setMatch[0] + ")");
  const runOperation = runInNewContext("(" + operationMatch[0] + ")", { valueAtPath, setWorkflowValueAtPath: setValue });
  const original = { payload: { items: [{ id: "a", score: 3 }, { id: "b", score: 1 }, { id: "c", score: 1 }] } };
  const sorted = runOperation("Sort", original, { sortBy: "score", order: "asc" });
  assert.deepEqual(JSON.parse(JSON.stringify(sorted.items)), [{ id: "b", score: 1 }, { id: "c", score: 1 }, { id: "a", score: 3 }]);
  const limited = runOperation("Limit", original, { limit: 2 });
  assert.equal(limited.items.length, 2);
  const deduplicated = runOperation("Remove Duplicates", { payload: { items: [{ id: "a", value: 1 }, { id: "a", value: 2 }, { id: "b", value: 3 }] } }, { dedupeBy: "id" });
  assert.deepEqual(JSON.parse(JSON.stringify(deduplicated.items)), [{ id: "a", value: 1 }, { id: "b", value: 3 }]);
  assert.equal(original.payload.items.length, 3, "operations must not mutate the input context");
});

test("workflow array operations reject invalid paths, fields, and bounds", () => {
  const setMatch = source.match(/function setWorkflowValueAtPath\([\s\S]*?\n\}/);
  const operationMatch = source.match(/function runWorkflowArrayOperation\([\s\S]*?\n\}/);
  const valueAtPath = (object, path) => String(path || "").replace(/\[(\d+)\]/g, ".$1").split(".").filter(Boolean).reduce((value, key) => value == null ? undefined : value[key], object);
  const setValue = runInNewContext("(" + setMatch[0] + ")");
  const runOperation = runInNewContext("(" + operationMatch[0] + ")", { valueAtPath, setWorkflowValueAtPath: setValue });
  assert.throws(() => setValue({}, "__proto__.polluted", true), /field path is invalid/);
  assert.throws(() => runOperation("Sort", { payload: { items: [{ id: 1 }] } }, { sortBy: "missing" }), /sortBy field/);
  assert.throws(() => runOperation("Limit", { payload: { items: [1] } }, { limit: 1001 }), /between 0 and 1000/);
  assert.throws(() => runOperation("Remove Duplicates", { payload: { items: [{ id: 1 }, {}] } }, { dedupeBy: "id" }), /dedupeBy field/);
});


test("Aggregate node collects multiple incoming branches and can flatten a selected array field", () => {
  assert.match(source, /function runWorkflowAggregateNode\(inputItems, context, parameters\)/);
  assert.match(source, /const value = valueAtPath\(getContext\(inputItem\.data\), sourceField\)/);
  assert.match(source, /items\.push\(\.\.\.value\)/);
  assert.match(source, /type === "Aggregate"/);
  const blockedStart = source.indexOf('} else if (["AWS Bedrock Chat Model"');
  const blockedEnd = source.indexOf('].includes(type)', blockedStart);
  assert.ok(blockedStart >= 0 && blockedEnd > blockedStart);
  assert.doesNotMatch(source.slice(blockedStart, blockedEnd), /"Aggregate"/);
});

test("Aggregate node collects values at runtime without mutating the source context", () => {
  const helperMatch = source.match(/function runWorkflowAggregateNode\([\s\S]*?\n\}/);
  assert.ok(helperMatch, "Aggregate helper should exist");
  const valueAtPath = (object, path) => String(path || "").replace(/\[(\d+)\]/g, ".$1").split(".").filter(Boolean).reduce((value, key) => value == null ? undefined : value[key], object);
  const getContext = value => value && typeof value === "object" ? (value.context && typeof value.context === "object" ? value.context : value) : {};
  const setWorkflowValueAtPath = (target, path, value) => { const keys=String(path||"").split(".").filter(Boolean);let cursor=target;for(const key of keys.slice(0,-1)){if(!cursor[key]||typeof cursor[key]!=="object")cursor[key]={};cursor=cursor[key]}cursor[keys[keys.length-1]]=value;return target; };
  const aggregate = runInNewContext("(" + helperMatch[0] + ")", { valueAtPath, getContext, setWorkflowValueAtPath });
  const inputs = [{ data: { context: { payload: { records: [{ id: 1 }, { id: 2 }] } } } }, { data: { context: { payload: { records: [{ id: 3 }] } } } }];
  const original = { payload: { existing: true } };
  const result = aggregate(inputs, original, { outputField: "payload.all", sourceField: "payload.records" });
  assert.deepEqual(JSON.parse(JSON.stringify(result.items)), [{ id: 1 }, { id: 2 }, { id: 3 }]);
  assert.deepEqual(JSON.parse(JSON.stringify(result.context.payload.all)), JSON.parse(JSON.stringify(result.items)));
  assert.equal(original.payload.all, undefined);
  assert.throws(() => aggregate([{ data: { context: {} } }], {}, { sourceField: "payload.missing" }), /sourceField on every incoming item/);
});


test("Transform node maps source fields and literal values into a nested output object", () => {
  assert.match(source, /function runWorkflowTransformNode\(context, parameters\)/);
  assert.match(source, /mapping\.from === "string"/);
  assert.match(source, /Object\.hasOwn\(mapping, "value"\)/);
  assert.match(source, /type === "Transform"/);
  const blockedStart = source.indexOf('} else if (["AWS Bedrock Chat Model"');
  const blockedEnd = source.indexOf('].includes(type)', blockedStart);
  assert.ok(blockedStart >= 0 && blockedEnd > blockedStart);
  assert.doesNotMatch(source.slice(blockedStart, blockedEnd), /"Transform"/);
});

test("Transform node creates a new context and rejects missing source fields and unsafe paths", () => {
  const helperMatch = source.match(/function runWorkflowTransformNode\([\s\S]*?\n\}/);
  assert.ok(helperMatch, "Transform helper should exist");
  const valueAtPath = (object, path) => String(path || "").replace(/\[(\d+)\]/g, ".$1").split(".").filter(Boolean).reduce((value, key) => value == null ? undefined : value[key], object);
  const setWorkflowValueAtPath = (target, path, value) => { const keys=String(path||"").split(".").filter(Boolean);if(!keys.length||keys.some(key=>["__proto__","prototype","constructor"].includes(key)))throw new Error("Workflow data field path is invalid.");let cursor=target;for(const key of keys.slice(0,-1)){if(!cursor[key]||typeof cursor[key]!=="object")cursor[key]={};cursor=cursor[key]}cursor[keys[keys.length-1]]=value;return target; };
  const transform = runInNewContext("(" + helperMatch[0] + ")", { valueAtPath, setWorkflowValueAtPath });
  const original = { payload: { email: "person@example.com", name: "Example" } };
  const result = transform(original, { outputField: "payload.result", mappings: { contact: { from: "payload.email" }, state: { value: "ready" } } });
  assert.deepEqual(JSON.parse(JSON.stringify(result.transformed)), { contact: "person@example.com", state: "ready" });
  assert.deepEqual(JSON.parse(JSON.stringify(result.context.payload.result)), { contact: "person@example.com", state: "ready" });
  assert.equal(original.payload.result, undefined);
  assert.throws(() => transform(original, { mappings: { missing: { from: "payload.unknown" } } }), /could not find source field/);
  assert.throws(() => transform(original, { mappings: { "__proto__.polluted": { value: true } } }), /field path is invalid/);
});


test("Date & Time format operation writes deterministic ISO output without mutating input", () => {
  const helper = source.match(/function runWorkflowDateTimeNode\([\s\S]*?\n\}/);
  assert.ok(helper, "Date & Time adapter should exist");
  const valueAtPath = (object, path) => String(path || "").replace(/\[(\d+)\]/g, ".$1").split(".").filter(Boolean).reduce((value, key) => value == null ? undefined : value[key], object);
  const setWorkflowValueAtPath = (target, path, value) => { const keys=String(path||"").split(".").filter(Boolean);if(!keys.length||keys.some(key=>["__proto__","prototype","constructor"].includes(key)))throw new Error("invalid path");let cursor=target;for(const key of keys.slice(0,-1)){if(!cursor[key]||typeof cursor[key]!=="object")cursor[key]={};cursor=cursor[key]}cursor[keys[keys.length-1]]=value;return target; };
  const run = runInNewContext("(" + helper[0] + ")", { valueAtPath, setWorkflowValueAtPath, Date, Intl, Object, JSON, Number, Math, String, Error });
  const input = { payload: { createdAt: "2026-01-02T03:04:05.000Z" } };
  const result = run(input, "Format date", { dateField: "payload.createdAt", format: "iso", outputField: "payload.formatted" });
  assert.equal(result.result, "2026-01-02T03:04:05.000Z");
  assert.equal(result.context.payload.formatted, result.result);
  assert.equal(input.payload.formatted, undefined);
  assert.throws(() => run({}, "Format date", { dateField: "payload.missing" }), /requires a valid payload.missing/);
});

test("Date & Time add operation validates amount and unit and supports negative offsets", () => {
  const helper = source.match(/function runWorkflowDateTimeNode\([\s\S]*?\n\}/);
  const valueAtPath = (object, path) => String(path || "").split(".").filter(Boolean).reduce((value, key) => value == null ? undefined : value[key], object);
  const setWorkflowValueAtPath = (target, path, value) => { const keys=String(path||"").split(".").filter(Boolean);if(!keys.length||keys.some(key=>["__proto__","prototype","constructor"].includes(key)))throw new Error("invalid path");let cursor=target;for(const key of keys.slice(0,-1)){if(!cursor[key]||typeof cursor[key]!=="object")cursor[key]={};cursor=cursor[key]}cursor[keys[keys.length-1]]=value;return target; };
  const run = runInNewContext("(" + helper[0] + ")", { valueAtPath, setWorkflowValueAtPath, Date, Intl, Object, JSON, Number, Math, String, Error });
  const result = run({}, "Add time", { date: "2026-01-01T00:00:00.000Z", amount: -2, unit: "days" });
  assert.equal(result.result, "2025-12-30T00:00:00.000Z");
  assert.throws(() => run({}, "Add time", { amount: 1, unit: "centuries" }), /amount or unit is invalid/);
  assert.throws(() => run({}, "Add time", { amount: 1000001, unit: "seconds" }), /amount or unit is invalid/);
});

test("Date & Time compare operation returns ordering and absolute difference", () => {
  const helper = source.match(/function runWorkflowDateTimeNode\([\s\S]*?\n\}/);
  const valueAtPath = (object, path) => String(path || "").split(".").filter(Boolean).reduce((value, key) => value == null ? undefined : value[key], object);
  const setWorkflowValueAtPath = (target, path, value) => { const keys=String(path||"").split(".").filter(Boolean);if(!keys.length||keys.some(key=>["__proto__","prototype","constructor"].includes(key)))throw new Error("invalid path");let cursor=target;for(const key of keys.slice(0,-1)){if(!cursor[key]||typeof cursor[key]!=="object")cursor[key]={};cursor=cursor[key]}cursor[keys[keys.length-1]]=value;return target; };
  const run = runInNewContext("(" + helper[0] + ")", { valueAtPath, setWorkflowValueAtPath, Date, Intl, Object, JSON, Number, Math, String, Error });
  const result = run({}, "Compare dates", { dateA: "2026-01-02T00:00:00.000Z", dateB: "2026-01-01T00:00:00.000Z" });
  assert.deepEqual(JSON.parse(JSON.stringify(result.result)), { comparison: "later", differenceMs: 86400000, differenceSeconds: 86400 });
  assert.throws(() => run({}, "Compare dates", { dateA: "not-a-date", dateB: "2026-01-01" }), /invalid date value/);
});


test("Crypto Hash creates a SHA-256 digest and stores it in the workflow context", () => {
  const helper = source.match(/function runWorkflowCryptoNode\([\s\S]*?\n\}/);
  assert.ok(helper, "Crypto adapter should exist");
  const valueAtPath = (object, path) => String(path || "").split(".").filter(Boolean).reduce((value, key) => value == null ? undefined : value[key], object);
  const setWorkflowValueAtPath = (target, path, value) => { const keys=String(path||"").split(".").filter(Boolean);if(!keys.length||keys.some(key=>["__proto__","prototype","constructor"].includes(key)))throw new Error("invalid path");let cursor=target;for(const key of keys.slice(0,-1)){if(!cursor[key]||typeof cursor[key]!=="object")cursor[key]={};cursor=cursor[key]}cursor[keys[keys.length-1]]=value;return target; };
  const run = runInNewContext("(" + helper[0] + ")", { valueAtPath, setWorkflowValueAtPath, Buffer, createHash, Object, JSON, Number, Math, String, Error });
  const result = run({ payload: { text: "hello" } }, "Hash", { valueField: "payload.text", algorithm: "sha256", outputField: "payload.digest" });
  assert.equal(result.result, "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824");
  assert.equal(result.context.payload.digest, result.result);
});

test("Crypto Hash rejects unsafe algorithms, unsupported encryption, and oversized input", () => {
  const helper = source.match(/function runWorkflowCryptoNode\([\s\S]*?\n\}/);
  const valueAtPath = (object, path) => String(path || "").split(".").filter(Boolean).reduce((value, key) => value == null ? undefined : value[key], object);
  const setWorkflowValueAtPath = (target, path, value) => { const keys=String(path||"").split(".").filter(Boolean);if(!keys.length||keys.some(key=>["__proto__","prototype","constructor"].includes(key)))throw new Error("invalid path");let cursor=target;for(const key of keys.slice(0,-1)){if(!cursor[key]||typeof cursor[key]!=="object")cursor[key]={};cursor=cursor[key]}cursor[keys[keys.length-1]]=value;return target; };
  const run = runInNewContext("(" + helper[0] + ")", { valueAtPath, setWorkflowValueAtPath, Buffer, createHash, Object, JSON, Number, Math, String, Error });
  assert.throws(() => run({ value: "hello" }, "Hash", { valueField: "value", algorithm: "md5" }), /algorithm must be sha256, sha384, or sha512/);
  assert.throws(() => run({ value: "hello" }, "Encrypt", {}), /supports Hash only/);
  assert.throws(() => run({ value: "x".repeat(1024 * 1024 + 1) }, "Hash", { valueField: "value" }), /exceeds the 1 MB limit/);
});


test("Convert to File creates a bounded in-memory JSON binary payload without writing to disk", () => {
  const helper = source.match(/function runWorkflowConvertFileNode\([\s\S]*?\n\}/);
  assert.ok(helper, "Convert to File adapter should exist");
  const valueAtPath = (object, path) => String(path || "").split(".").filter(Boolean).reduce((value, key) => value == null ? undefined : value[key], object);
  const setWorkflowValueAtPath = (target, path, value) => { const keys=String(path||"").split(".").filter(Boolean);if(!keys.length||keys.some(key=>["__proto__","prototype","constructor"].includes(key)))throw new Error("invalid path");let cursor=target;for(const key of keys.slice(0,-1)){if(!cursor[key]||typeof cursor[key]!=="object")cursor[key]={};cursor=cursor[key]}cursor[keys[keys.length-1]]=value;return target; };
  const run = runInNewContext("(" + helper[0] + ")", { valueAtPath, setWorkflowValueAtPath, Buffer, JSON, String, Error, Object });
  const input = { payload: { customer: "Asha", active: true } };
  const result = run(input, "Convert JSON to file", { sourceField: "payload", fileName: "customers", outputField: "binary.data" });
  const binary = result.context.binary.data;
  assert.equal(binary.fileName, "customers.json");
  assert.equal(binary.mimeType, "application/json");
  assert.deepEqual(JSON.parse(Buffer.from(binary.data, "base64").toString("utf8")), input.payload);
  assert.equal(input.binary, undefined);
});

test("Convert to File rejects unsupported operations, unsafe file paths, and oversized data", () => {
  const helper = source.match(/function runWorkflowConvertFileNode\([\s\S]*?\n\}/);
  const valueAtPath = (object, path) => String(path || "").split(".").filter(Boolean).reduce((value, key) => value == null ? undefined : value[key], object);
  const setWorkflowValueAtPath = (target, path, value) => { const keys=String(path||"").split(".").filter(Boolean);if(!keys.length||keys.some(key=>["__proto__","prototype","constructor"].includes(key)))throw new Error("invalid path");let cursor=target;for(const key of keys.slice(0,-1)){if(!cursor[key]||typeof cursor[key]!=="object")cursor[key]={};cursor=cursor[key]}cursor[keys[keys.length-1]]=value;return target; };
  const run = runInNewContext("(" + helper[0] + ")", { valueAtPath, setWorkflowValueAtPath, Buffer, JSON, String, Error, Object });
  assert.throws(() => run({}, "Convert to CSV", {}), /supports JSON conversion only/);
  assert.throws(() => run({ payload: {} }, "Convert JSON to file", { fileName: "../secret.json" }), /simple file name/);
  assert.throws(() => run({ payload: "x".repeat(1024 * 1024) }, "Convert JSON to file", {}), /exceeds the 1 MB limit/);
});


test("Extract from File reads in-memory UTF-8 text and JSON without disk access", () => {
  const helper = source.match(/function runWorkflowExtractFileNode\([\s\S]*?\n\}/);
  assert.ok(helper, "Extract from File adapter should exist");
  const valueAtPath = (object, path) => String(path || "").split(".").filter(Boolean).reduce((value, key) => value == null ? undefined : value[key], object);
  const setWorkflowValueAtPath = (target, path, value) => { const keys=String(path||"").split(".").filter(Boolean);if(!keys.length||keys.some(key=>["__proto__","prototype","constructor"].includes(key)))throw new Error("invalid path");let cursor=target;for(const key of keys.slice(0,-1)){if(!cursor[key]||typeof cursor[key]!=="object")cursor[key]={};cursor=cursor[key]}cursor[keys[keys.length-1]]=value;return target; };
  const run = runInNewContext("(" + helper[0] + ")", { valueAtPath, setWorkflowValueAtPath, Buffer, JSON, String, Error, Object, Set });
  const json = Buffer.from(JSON.stringify({ customer: "Asha" })).toString("base64");
  const result = run({ binary: { data: { data: json, mimeType: "application/json", fileName: "customer.json" } } }, "Extract data", {});
  assert.deepEqual(JSON.parse(JSON.stringify(result.result)), { customer: "Asha" });
  const textData = Buffer.from("hello workflow").toString("base64");
  assert.equal(run({ binary: { data: { data: textData, mimeType: "text/plain", fileName: "note.txt" } } }, "Extract text", {}).result, "hello workflow");
});

test("Extract from File parses quoted CSV safely and rejects malformed or oversized binary data", () => {
  const helper = source.match(/function runWorkflowExtractFileNode\([\s\S]*?\n\}/);
  const csvHelper = source.match(/function parseWorkflowCsv\([\s\S]*?\n\}/);
  const parseCsv = runInNewContext("(" + csvHelper[0] + ")", { Error, Set });
  const valueAtPath = (object, path) => String(path || "").split(".").filter(Boolean).reduce((value, key) => value == null ? undefined : value[key], object);
  const setWorkflowValueAtPath = (target, path, value) => { const keys=String(path||"").split(".").filter(Boolean);if(!keys.length||keys.some(key=>["__proto__","prototype","constructor"].includes(key)))throw new Error("invalid path");let cursor=target;for(const key of keys.slice(0,-1)){if(!cursor[key]||typeof cursor[key]!=="object")cursor[key]={};cursor=cursor[key]}cursor[keys[keys.length-1]]=value;return target; };
  const run = runInNewContext("(" + helper[0] + ")", { valueAtPath, setWorkflowValueAtPath, Buffer, JSON, String, Error, Object, Set, parseWorkflowCsv: parseCsv });
  const csv = Buffer.from(["name,note", 'Asha,"hello, world"', ""].join(String.fromCharCode(10))).toString("base64");
  const parsed = run({ binary: { data: { data: csv, mimeType: "text/csv", fileName: "people.csv" } } }, "Extract data", {});
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.result)), [{ name: "Asha", note: "hello, world" }]);
  assert.throws(() => run({ binary: { data: { data: "not base64!", mimeType: "text/plain" } } }, "Extract text", {}), /valid standard base64/);
  const large = Buffer.from("x".repeat(1024 * 1024 + 1)).toString("base64");
  assert.throws(() => run({ binary: { data: { data: large, mimeType: "text/plain" } } }, "Extract text", {}), /between 1 byte and 1 MB/);
});


test("implemented workflow adapters are excluded from the fail-closed unsupported integration list", () => {
  const end = source.indexOf('].includes(type)) {status="blocked"');
  const start = source.lastIndexOf('else if ([', end);
  assert.ok(start >= 0 && end > start, "blocked integration list should exist");
  const blocked = source.slice(start, end);
  for (const type of ["HTTP Request", "Date & Time", "Crypto", "Convert to File", "Extract from File"]) assert.equal(blocked.includes('"' + type + '"'), false, type + " should dispatch to its implementation");
});


test("Slack workflow node supports Send message and Get channel history only", () => {
  assert.match(source, /async function runWorkflowSlackNode\(node, context, inputItems, executionSignal, dependencies = \{\}\)/);
  assert.match(source, /if \(operation === "Send message"\)/);
  assert.match(source, /operation !== "Get channel history"/);
  assert.match(source, /runBuiltinTool\(\{ toolName: "slack_webhook", toolInput: message \}, context, inputItems, executionSignal\)/);
  const end = source.indexOf('].includes(type)) {status="blocked"');
  const start = source.lastIndexOf('else if ([', end);
  assert.ok(start >= 0 && end > start);
  assert.equal(source.slice(start, end).includes('"Slack"'), false);
});


test("GitHub workflow adapter restricts host, token, repository path, and supported operations", async () => {
  const helper = source.match(/async function runWorkflowGitHubNode\([\s\S]*?\n\}/);
  assert.ok(helper, "GitHub adapter should exist");
  let captured=null;
  const run = runInNewContext("(" + helper[0] + ")", { process, URL, Set, String, Number, JSON, Error, encodeURIComponent, interpolateMcpValue: value => value, lookup: async () => [{ address: "93.184.216.34", family: 4 }], isPublicAddress: () => true, requestPinnedWorkflowHttp: async (...args) => { captured=args; return { statusCode: 200, body: JSON.stringify({ ok: true }) }; } });
  await assert.rejects(() => run({ appOperation: "Get repository", appResourceId: "owner/repo" }, {}, null, { env: {} }), /HTTP_REQUEST_ALLOWED_HOSTS/);
  await assert.rejects(() => run({ appOperation: "Get repository", appResourceId: "owner/repo" }, {}, null, { env: { HTTP_REQUEST_ALLOWED_HOSTS: "api.github.com" } }), /HTTP_REQUEST_TOKEN_API_GITHUB_COM/);
  await assert.rejects(() => run({ appOperation: "Get repository", appResourceId: "../repo" }, {}, null, { env: { HTTP_REQUEST_ALLOWED_HOSTS: "api.github.com", HTTP_REQUEST_TOKEN_API_GITHUB_COM: "token" } }), /valid owner\/repository/);
  await assert.rejects(() => run({ appOperation: "Delete repository", appResourceId: "owner/repo" }, {}, null, { env: { HTTP_REQUEST_ALLOWED_HOSTS: "api.github.com", HTTP_REQUEST_TOKEN_API_GITHUB_COM: "token" } }), /supports Get repository/);
  await assert.rejects(() => run({ appOperation: "Create pull request", appResourceId: "owner/repo", appParameters: JSON.stringify({ title: "Bad branch", head: "../evil", base: "main" }) }, {}, null, { env: { HTTP_REQUEST_ALLOWED_HOSTS: "api.github.com", HTTP_REQUEST_TOKEN_API_GITHUB_COM: "token" } }), /valid branch names/);
  const success = await run({ appOperation: "Create issue", appResourceId: "owner/repo", appParameters: JSON.stringify({ title: "Workflow issue", body: "Created from Asha" }) }, {}, null, { env: { HTTP_REQUEST_ALLOWED_HOSTS: "api.github.com", HTTP_REQUEST_TOKEN_API_GITHUB_COM: "test-token" } });
  assert.deepEqual(JSON.parse(JSON.stringify(success.result)), { ok: true });
  assert.equal(captured[0].hostname, "api.github.com");
  assert.equal(captured[2], "POST");
  assert.deepEqual(JSON.parse(captured[4]), { title: "Workflow issue", body: "Created from Asha" });
});


test("Discord workflow adapter validates the operation, message size, and pinned webhook destination", () => {
  assert.match(source, /async function runWorkflowDiscordNode\(node, context, executionSignal, dependencies = \{\}\)/);
  assert.match(source, /endpoint\.hostname !== "discord\.com"/);
  assert.match(source, /endpoint\.pathname\)/);
  assert.match(source, /requestPinned\(\{ url: endpoint\.toString\(\), hostname: endpoint\.hostname \}/);
  const end = source.indexOf('].includes(type)) {status="blocked"');
  const start = source.lastIndexOf('else if ([', end);
  assert.ok(start >= 0 && end > start);
  assert.equal(source.slice(start, end).includes('"Discord"'), false);
});


test("Discord webhook adapter sends interpolated content through pinned transport", async () => {
  const helper = source.match(/async function runWorkflowDiscordNode\([\s\S]*?\n\}/);
  assert.ok(helper, "Discord adapter should exist");
  let captured = null;
  const interpolate = (value, context) => String(value).replace(/\{\{\s*([\w.$\[\]]+)\s*\}\}/g, (_, path) => path.split(".").reduce((current, key) => current == null ? "" : current[key], context) ?? "");
  const run = runInNewContext("(" + helper[0] + ")", { URL, String, JSON, Error, interpolateMcpValue: interpolate, lookup: async () => [{ address: "93.184.216.34", family: 4 }], isPublicAddress: () => true, requestPinnedMcp: async (...args) => { captured = args; return { statusCode: 204, body: "" }; }, requestPinnedWorkflowHttp: async () => { throw new Error("not used by webhook send"); } });
  const result = await run({ appOperation: "Send message", appParameters: JSON.stringify({ message: "Hello {{payload.customer}}" }) }, { payload: { customer: "Asha" } }, null, { env: { DISCORD_WEBHOOK_URL: "https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz" } });
  assert.equal(result.delivered, true);
  assert.equal(captured[0].hostname, "discord.com");
  assert.deepEqual(JSON.parse(captured[3]), { content: "Hello Asha" });
  await assert.rejects(() => run({ appOperation: "Send message", appParameters: JSON.stringify({ message: "Hi" }) }, {}, null, { env: { DISCORD_WEBHOOK_URL: "https://evil.example/api/webhooks/123/secret" } }), /HTTPS discord.com webhook URL/);
});


test("Telegram adapter validates chat IDs and message limits and uses the pinned API host", async () => {
  const helper = source.match(/async function runWorkflowTelegramNode\([\s\S]*?\n\}/);
  assert.ok(helper, "Telegram adapter should exist");
  let captured = null;
  const interpolate = (value, context) => typeof value === "string" ? value.replace(/\{\{\s*([\w.$\[\]]+)\s*\}\}/g, (_, path) => path.split(".").reduce((current, key) => current == null ? "" : current[key], context) ?? "") : value;
  const run = runInNewContext("(" + helper[0] + ")", { URL, String, JSON, Error, Set, interpolateMcpValue: interpolate, lookup: async () => [{ address: "93.184.216.34", family: 4 }], isPublicAddress: () => true, requestPinnedWorkflowHttp: async (...args) => { captured = args; return { statusCode: 200, body: JSON.stringify({ ok: true, result: { message_id: 123 } }) }; } });
  const token = "123456789:abcdefghijklmnopqrstuvwxyzABCDE";
  const result = await run({ appOperation: "Send message", appParameters: JSON.stringify({ chatId: "-100123456789", message: "Hello {{payload.customer}}" }) }, { payload: { customer: "Asha" } }, null, { env: { TELEGRAM_BOT_TOKEN: token } });
  assert.equal(result.delivered, true);
  assert.equal(captured[0].hostname, "api.telegram.org");
  assert.equal(captured[2], "POST");
  assert.deepEqual(JSON.parse(captured[4]), { chat_id: "-100123456789", text: "Hello Asha" });
  assert.equal(JSON.stringify(result).includes(token), false);
  await assert.rejects(() => run({ appOperation: "Send message", appParameters: JSON.stringify({ chatId: "bad id", message: "Hi" }) }, {}, null, { env: { TELEGRAM_BOT_TOKEN: token } }), /valid numeric chat ID/);
});


test("Notion adapter validates host, token, IDs, and operation-specific inputs", async () => {
  const helper = source.match(/async function runWorkflowNotionNode\([\s\S]*?\n\}/);
  assert.ok(helper, "Notion adapter should exist");
  let captured = null;
  const run = runInNewContext("(" + helper[0] + ")", { process, URL, Set, String, Number, JSON, Error, Buffer, interpolateMcpValue: value => value, lookup: async () => [{ address: "93.184.216.34", family: 4 }], isPublicAddress: () => true, requestPinnedWorkflowHttp: async (...args) => { captured = args; return { statusCode: 200, body: JSON.stringify({ id: "page-id" }) }; } });
  await assert.rejects(() => run({ appOperation: "Search pages" }, {}, null, { env: {} }), /HTTP_REQUEST_ALLOWED_HOSTS/);
  await assert.rejects(() => run({ appOperation: "Search pages" }, {}, null, { env: { HTTP_REQUEST_ALLOWED_HOSTS: "api.notion.com" } }), /HTTP_REQUEST_TOKEN_API_NOTION_COM/);
  await assert.rejects(() => run({ appOperation: "Get page", appResourceId: "../bad" }, {}, null, { env: { HTTP_REQUEST_ALLOWED_HOSTS: "api.notion.com", HTTP_REQUEST_TOKEN_API_NOTION_COM: "test-token" } }), /valid page, database, or block ID/);
  const success = await run({ appOperation: "Create page", appParameters: JSON.stringify({ parentId: "12345678-1234-1234-1234-123456789012", properties: { Name: { title: [{ text: { content: "Asha" } }] } } }) }, {}, null, { env: { HTTP_REQUEST_ALLOWED_HOSTS: "api.notion.com", HTTP_REQUEST_TOKEN_API_NOTION_COM: "test-token" } });
  assert.deepEqual(JSON.parse(JSON.stringify(success.result)), { id: "page-id" });
  assert.equal(captured[0].hostname, "api.notion.com");
  assert.equal(captured[2], "POST");
  assert.equal(captured[3]["notion-version"], "2022-06-28");
  assert.equal(JSON.parse(captured[4]).parent.database_id, "12345678-1234-1234-1234-123456789012");
});


test("Google Sheets adapter builds pinned append requests and validates IDs, ranges, and rows", async () => {
  const helper = source.match(/async function runWorkflowGoogleSheetsNode\([\s\S]*?\n\}/);
  assert.ok(helper, "Google Sheets adapter should exist");
  let captured = null;
  const run = runInNewContext("(" + helper[0] + ")", { process, URL, Set, String, Number, JSON, Error, Buffer, encodeURIComponent, interpolateMcpValue: value => value, lookup: async () => [{ address: "93.184.216.34", family: 4 }], isPublicAddress: () => true, requestPinnedWorkflowHttp: async (...args) => { captured = args; return { statusCode: 200, body: JSON.stringify({ updates: { updatedRows: 1 } }) }; } });
  await assert.rejects(() => run({ appOperation: "Get rows", appResourceId: "spreadsheet_123456789" }, {}, null, { env: {} }), /HTTP_REQUEST_ALLOWED_HOSTS/);
  await assert.rejects(() => run({ appOperation: "Get rows", appResourceId: "spreadsheet_123456789" }, {}, null, { env: { HTTP_REQUEST_ALLOWED_HOSTS: "sheets.googleapis.com" } }), /HTTP_REQUEST_TOKEN_SHEETS_GOOGLEAPIS_COM/);
  await assert.rejects(() => run({ appOperation: "Get rows", appResourceId: "../bad", appParameters: JSON.stringify({ range: "Sheet1!A1:B2" }) }, {}, null, { env: { HTTP_REQUEST_ALLOWED_HOSTS: "sheets.googleapis.com", HTTP_REQUEST_TOKEN_SHEETS_GOOGLEAPIS_COM: "test-token" } }), /valid spreadsheet ID/);
  const result = await run({ appOperation: "Append row", appResourceId: "spreadsheet_123456789", appParameters: JSON.stringify({ range: "Sheet1!A:B", row: ["Asha", 42] }) }, {}, null, { env: { HTTP_REQUEST_ALLOWED_HOSTS: "sheets.googleapis.com", HTTP_REQUEST_TOKEN_SHEETS_GOOGLEAPIS_COM: "test-token" } });
  assert.deepEqual(JSON.parse(JSON.stringify(result.result)), { updates: { updatedRows: 1 } });
  assert.equal(captured[0].hostname, "sheets.googleapis.com");
  assert.equal(captured[2], "POST");
  assert.equal(captured[0].searchParams.get("valueInputOption"), "USER_ENTERED");
  assert.deepEqual(JSON.parse(captured[4]), { values: [["Asha", 42]] });
});


test("Airtable adapter is not intercepted by the fail-closed integration list", () => {
  const end = source.indexOf('].includes(type)) {status="blocked"');
  const start = source.lastIndexOf('else if ([', end);
  assert.ok(start >= 0 && end > start);
  assert.equal(source.slice(start, end).includes('"Airtable"'), false);
});


test("Airtable adapter validates host, token, base/table IDs, and builds record writes", async () => {
  const helper = source.match(/async function runWorkflowAirtableNode\([\s\S]*?\n\}/);
  assert.ok(helper, "Airtable adapter should exist");
  let captured = null;
  const run = runInNewContext("(" + helper[0] + ")", { process, URL, Set, String, Number, JSON, Error, Buffer, encodeURIComponent, interpolateMcpValue: value => value, lookup: async () => [{ address: "93.184.216.34", family: 4 }], isPublicAddress: () => true, requestPinnedWorkflowHttp: async (...args) => { captured = args; return { statusCode: 200, body: JSON.stringify({ records: [{ id: "rec123456789" }] }) }; } });
  await assert.rejects(() => run({ appOperation: "List records", appResourceId: "app123456789/Table" }, {}, null, { env: {} }), /HTTP_REQUEST_ALLOWED_HOSTS/);
  await assert.rejects(() => run({ appOperation: "List records", appResourceId: "app123456789/Table" }, {}, null, { env: { HTTP_REQUEST_ALLOWED_HOSTS: "api.airtable.com" } }), /HTTP_REQUEST_TOKEN_API_AIRTABLE_COM/);
  const result = await run({ appOperation: "Create record", appResourceId: "app123456789/Table Name", appParameters: JSON.stringify({ fields: { Name: "Asha", Score: 42 } }) }, {}, null, { env: { HTTP_REQUEST_ALLOWED_HOSTS: "api.airtable.com", HTTP_REQUEST_TOKEN_API_AIRTABLE_COM: "test-token" } });
  assert.deepEqual(JSON.parse(JSON.stringify(result.result)), { records: [{ id: "rec123456789" }] });
  assert.equal(captured[0].hostname, "api.airtable.com");
  assert.equal(captured[2], "POST");
  assert.deepEqual(JSON.parse(captured[4]), { records: [{ fields: { Name: "Asha", Score: 42 } }] });
  await assert.rejects(() => run({ appOperation: "Get record", appResourceId: "app123456789/Table", appParameters: JSON.stringify({ recordId: "../bad" }) }, {}, null, { env: { HTTP_REQUEST_ALLOWED_HOSTS: "api.airtable.com", HTTP_REQUEST_TOKEN_API_AIRTABLE_COM: "test-token" } }), /valid record ID/);
});





test("Gmail Send email validates recipients and sends through pinned Gmail API transport", async () => {
  const helper = source.match(/async function runWorkflowGmailNode\([\s\S]*?\n\}/);
  assert.ok(helper, "Gmail adapter should exist");
  let captured = null;
  const run = runInNewContext("(" + helper[0] + ")", {
    URL, Buffer, String, JSON, Set, Error, encodeURIComponent,
    interpolateMcpValue: (value, context) => typeof value === "string" ? value.replace(/\{\{\s*([\w.$\[\]]+)\s*\}\}/g, (_, path) => path.split(".").reduce((current, key) => current == null ? "" : current[key], context) ?? "") : value,
    lookup: async () => [{ address: "93.184.216.34", family: 4 }],
    isPublicAddress: () => true,
    requestPinnedWorkflowHttp: async (...args) => { captured = args; return { statusCode: 200, body: JSON.stringify({ id: "sent-message-1", threadId: "thread-1", labelIds: ["SENT"] }) }; }
  });
  const env = { HTTP_REQUEST_ALLOWED_HOSTS: "gmail.googleapis.com", HTTP_REQUEST_TOKEN_GMAIL_GOOGLEAPIS_COM: "test-oauth-token" };
  await assert.rejects(() => run({ appOperation: "Send email", appParameters: JSON.stringify({ to: "bad-address", subject: "Hello", body: "Hi" }) }, {}, null, { env }), /invalid email address/);
  await assert.rejects(() => run({ appOperation: "Send email", appParameters: JSON.stringify({ to: "a@example.com", subject: "Hello", body: "Hi" }) }, {}, null, { env: { ...env, HTTP_REQUEST_ALLOWED_HOSTS: "" } }), /HTTP_REQUEST_ALLOWED_HOSTS/);
  const result = await run({ appOperation: "Send email", appParameters: JSON.stringify({ to: "asha@example.com", cc: "team@example.com", subject: "Hello {{payload.name}}", body: "Welcome {{payload.name}}" }) }, { payload: { name: "Asha" } }, null, { env });
  assert.deepEqual(JSON.parse(JSON.stringify(result.result)), { id: "sent-message-1", threadId: "thread-1", labelIds: ["SENT"] });
  assert.equal(captured[0].hostname, "gmail.googleapis.com");
  assert.equal(captured[0].pathname, "/gmail/v1/users/me/messages/send");
  assert.equal(captured[2], "POST");
  assert.equal(captured[3].authorization, "Bearer test-oauth-token");
  const request = JSON.parse(captured[4]);
  const mime = Buffer.from(request.raw, "base64url").toString("utf8");
  assert.match(mime, /To: asha@example.com/);
  assert.match(mime, /Cc: team@example.com/);
  assert.match(mime, /Subject: =\?UTF-8\?B\?/);
  assert.match(mime, /V2VsY29tZSBBc2hh/);
  assert.equal(mime.includes("test-oauth-token"), false);
});

test("Gmail workflow node dispatches to its real adapter and is not fail-closed", () => {
  assert.match(source, /else if \(type === "Gmail"\) \{[\s\S]*?runWorkflowGmailNode/);
  const blocked = source.match(/else if\s*\(\s*\[([\s\S]*?)\]\.includes\(type\)\)\s*\{\s*status="blocked"/);
  assert.ok(blocked, "blocked integration list should exist");
  assert.equal(blocked[1].includes('"Gmail"'), false);
});


test("Google Drive Search files and Get file use bounded metadata-only pinned API requests", async () => {
  const helper = source.match(/async function runWorkflowGoogleDriveNode\([\s\S]*?\n\}/);
  assert.ok(helper, "Google Drive adapter should exist");
  let captured = null;
  const run = runInNewContext("(" + helper[0] + ")", {
    URL, URLSearchParams, String, JSON, Set, Error, encodeURIComponent, Object, Array, Number,
    interpolateMcpValue: (value, context) => typeof value === "string" ? value.replace(/\{\{\s*([\w.$\[\]]+)\s*\}\}/g, (_, path) => path.split(".").reduce((current, key) => current == null ? "" : current[key], context) ?? "") : value,
    lookup: async () => [{ address: "93.184.216.34", family: 4 }],
    isPublicAddress: () => true,
    requestPinnedWorkflowHttp: async (...args) => { captured = args; const payload = args[0].pathname === "/drive/v3/files" ? { files: [{ id: "drive-file-123456", name: "Report", mimeType: "text/plain", webViewLink: "https://drive.google.com/file/d/drive-file-123456" }], nextPageToken: "next-page" } : { id: "drive-file-123456", name: "Report", mimeType: "text/plain", size: "42" }; return { statusCode: 200, body: JSON.stringify(payload) }; }
  });
  const env = { HTTP_REQUEST_ALLOWED_HOSTS: "www.googleapis.com", HTTP_REQUEST_TOKEN_WWW_GOOGLEAPIS_COM: "test-oauth-token" };
  await assert.rejects(() => run({ appOperation: "Search files", appParameters: JSON.stringify({ query: "x", pageSize: 101 }) }, {}, null, { env }), /pageSize must be between 1 and 100/);
  await assert.rejects(() => run({ appOperation: "Search files", appParameters: JSON.stringify({ query: "x" }) }, {}, null, { env: { ...env, HTTP_REQUEST_ALLOWED_HOSTS: "" } }), /HTTP_REQUEST_ALLOWED_HOSTS/);
  const search = await run({ appOperation: "Search files", appParameters: JSON.stringify({ query: "name contains 'Report'", pageSize: 10 }) }, {}, null, { env });
  assert.deepEqual(JSON.parse(JSON.stringify(search.result)), { files: [{ id: "drive-file-123456", name: "Report", mimeType: "text/plain", webViewLink: "https://drive.google.com/file/d/drive-file-123456" }], nextPageToken: "next-page" });
  assert.equal(captured[0].hostname, "www.googleapis.com");
  assert.equal(captured[0].pathname, "/drive/v3/files");
  assert.equal(captured[2], "GET");
  assert.equal(captured[3].authorization, "Bearer test-oauth-token");
  assert.equal(captured[0].searchParams.get("pageSize"), "10");
  assert.equal(captured[0].searchParams.get("q"), "(name contains 'Report') and trashed = false");
  const get = await run({ appOperation: "Get file", appResourceId: "drive-file-123456" }, {}, null, { env });
  assert.equal(get.result.id, "drive-file-123456");
  assert.match(captured[0].pathname, /\/drive\/v3\/files\/drive-file-123456$/);
  await assert.rejects(() => run({ appOperation: "Get file", appResourceId: "../private" }, {}, null, { env }), /valid file ID/);
});

test("Google Drive workflow node dispatches to its metadata adapter", () => {
  assert.match(source, /else if \(type === "Google Drive"\) \{[\s\S]*?runWorkflowGoogleDriveNode/);
});


test("Outlook Send email validates recipients and uses the pinned Microsoft Graph endpoint", async () => {
  const helper = source.match(/async function runWorkflowOutlookNode\([\s\S]*?\n\}/);
  assert.ok(helper, "Outlook adapter should exist");
  let captured = null;
  const run = runInNewContext("(" + helper[0] + ")", {
    URL, Buffer, String, JSON, Set, Error, encodeURIComponent,
    interpolateMcpValue: (value, context) => typeof value === "string" ? value.replace(/\{\{\s*([\w.$\[\]]+)\s*\}\}/g, (_, path) => path.split(".").reduce((current, key) => current == null ? "" : current[key], context) ?? "") : value,
    lookup: async () => [{ address: "93.184.216.34", family: 4 }],
    isPublicAddress: () => true,
    requestPinnedWorkflowHttp: async (...args) => { captured = args; return { statusCode: 202, body: "" }; }
  });
  const env = { HTTP_REQUEST_ALLOWED_HOSTS: "graph.microsoft.com", HTTP_REQUEST_TOKEN_GRAPH_MICROSOFT_COM: "test-oauth-token" };
  await assert.rejects(() => run({ appOperation: "Send email", appParameters: JSON.stringify({ to: "bad-address", subject: "Hello", body: "Hi" }) }, {}, null, { env }), /invalid email address/);
  await assert.rejects(() => run({ appOperation: "Send email", appParameters: JSON.stringify({ to: "a@example.com", subject: "Hello", body: "Hi" }) }, {}, null, { env: { ...env, HTTP_REQUEST_ALLOWED_HOSTS: "" } }), /HTTP_REQUEST_ALLOWED_HOSTS/);
  const result = await run({ appOperation: "Send email", appParameters: JSON.stringify({ to: "asha@example.com", cc: "team@example.com", subject: "Hello {{payload.name}}", body: "Welcome {{payload.name}}" }) }, { payload: { name: "Asha" } }, null, { env });
  assert.deepEqual(JSON.parse(JSON.stringify(result.result)), { delivered: true, statusCode: 202 });
  assert.equal(captured[0].hostname, "graph.microsoft.com");
  assert.equal(captured[0].pathname, "/v1.0/me/sendMail");
  assert.equal(captured[2], "POST");
  assert.equal(captured[3].authorization, "Bearer test-oauth-token");
  const body = JSON.parse(captured[4]);
  assert.deepEqual(body.message.toRecipients, [{ emailAddress: { address: "asha@example.com" } }]);
  assert.deepEqual(body.message.ccRecipients, [{ emailAddress: { address: "team@example.com" } }]);
  assert.equal(body.message.subject, "Hello Asha");
  assert.equal(body.message.body.content, "Welcome Asha");
  assert.equal(body.saveToSentItems, true);
  assert.equal(captured[4].includes("test-oauth-token"), false);
});

test("Microsoft Outlook workflow node dispatches to its Send email adapter", () => {
  assert.match(source, /else if \(type === "Microsoft Outlook"\) \{[\s\S]*?runWorkflowOutlookNode/);
});


test("Google Calendar List events and Get event use bounded read-only pinned API requests", async () => {
  const helper = source.match(/async function runWorkflowGoogleCalendarNode\([\s\S]*?\n\}/);
  assert.ok(helper, "Google Calendar adapter should exist");
  let captured = null;
  const run = runInNewContext("(" + helper[0] + ")", {
    URL, String, JSON, Set, Error, encodeURIComponent, Object, Array, Number, Date, RegExp,
    interpolateMcpValue: (value, context) => typeof value === "string" ? value.replace(/\{\{\s*([\w.$\[\]]+)\s*\}\}/g, (_, path) => path.split(".").reduce((current, key) => current == null ? "" : current[key], context) ?? "") : value,
    lookup: async () => [{ address: "93.184.216.34", family: 4 }],
    isPublicAddress: () => true,
    requestPinnedWorkflowHttp: async (...args) => { captured = args; const payload = args[0].pathname.endsWith("/events") ? { items: [{ id: "event_12345", summary: "Review", status: "confirmed", start: { dateTime: "2026-12-06T10:00:00Z" } }], nextPageToken: "next-page", timeZone: "UTC" } : { id: "event_12345", summary: "Review", status: "confirmed" }; return { statusCode: 200, body: JSON.stringify(payload) }; }
  });
  const env = { HTTP_REQUEST_ALLOWED_HOSTS: "www.googleapis.com", HTTP_REQUEST_TOKEN_CALENDAR_GOOGLEAPIS_COM: "test-oauth-token" };
  await assert.rejects(() => run({ appOperation: "List events", appParameters: JSON.stringify({ maxResults: 251 }) }, {}, null, { env }), /maxResults must be between 1 and 250/);
  await assert.rejects(() => run({ appOperation: "List events", appParameters: JSON.stringify({}) }, {}, null, { env: { ...env, HTTP_REQUEST_ALLOWED_HOSTS: "" } }), /HTTP_REQUEST_ALLOWED_HOSTS/);
  const list = await run({ appOperation: "List events", appParameters: JSON.stringify({ calendarId: "primary", maxResults: 10, timeMin: "2026-12-05T00:00:00Z" }) }, {}, null, { env });
  assert.equal(list.result.items[0].id, "event_12345");
  assert.equal(list.result.nextPageToken, "next-page");
  assert.equal(captured[0].hostname, "www.googleapis.com");
  assert.equal(captured[0].pathname, "/calendar/v3/calendars/primary/events");
  assert.equal(captured[2], "GET");
  assert.equal(captured[3].authorization, "Bearer test-oauth-token");
  assert.equal(captured[0].searchParams.get("maxResults"), "10");
  const event = await run({ appOperation: "Get event", appResourceId: "primary", appParameters: JSON.stringify({ eventId: "event_12345" }) }, {}, null, { env });
  assert.equal(event.result.id, "event_12345");
  assert.match(captured[0].pathname, /\/events\/event_12345$/);
  await assert.rejects(() => run({ appOperation: "Get event", appResourceId: "primary", appParameters: JSON.stringify({ eventId: "../private" }) }, {}, null, { env }), /valid event ID/);
});

test("Google Calendar workflow node dispatches to its read-only adapter", () => {
  assert.match(source, /else if \(type === "Google Calendar"\) \{[\s\S]*?runWorkflowGoogleCalendarNode/);
});


test("Microsoft Teams Send message validates IDs and uses the pinned Graph channel endpoint", async () => {
  const helper = source.match(/async function runWorkflowTeamsNode\([\s\S]*?\n\}/);
  assert.ok(helper, "Microsoft Teams adapter should exist");
  let captured = null;
  const run = runInNewContext("(" + helper[0] + ")", {
    URL, Buffer, String, JSON, Set, Error, encodeURIComponent,
    interpolateMcpValue: (value, context) => typeof value === "string" ? value.replace(/\{\{\s*([\w.$\[\]]+)\s*\}\}/g, (_, path) => path.split(".").reduce((current, key) => current == null ? "" : current[key], context) ?? "") : value,
    lookup: async () => [{ address: "93.184.216.34", family: 4 }],
    isPublicAddress: () => true,
    requestPinnedWorkflowHttp: async (...args) => { captured = args; return { statusCode: 201, body: JSON.stringify({ id: "teams-message-123" }) }; }
  });
  const env = { HTTP_REQUEST_ALLOWED_HOSTS: "graph.microsoft.com", HTTP_REQUEST_TOKEN_TEAMS_GRAPH_MICROSOFT_COM: "test-oauth-token" };
  await assert.rejects(() => run({ appOperation: "Send message", appParameters: JSON.stringify({ teamId: "../evil", channelId: "channel-123", message: "Hi" }) }, {}, null, { env }), /valid team ID/);
  await assert.rejects(() => run({ appOperation: "Send message", appParameters: JSON.stringify({ teamId: "team-12345", channelId: "channel-123", message: "Hi" }) }, {}, null, { env: { ...env, HTTP_REQUEST_ALLOWED_HOSTS: "" } }), /HTTP_REQUEST_ALLOWED_HOSTS/);
  const result = await run({ appOperation: "Send message", appParameters: JSON.stringify({ teamId: "team-12345", channelId: "19:channel@thread.tacv2", message: "Hello {{payload.name}}" }) }, { payload: { name: "Asha" } }, null, { env });
  assert.deepEqual(JSON.parse(JSON.stringify(result.result)), { delivered: true, messageId: "teams-message-123" });
  assert.equal(captured[0].hostname, "graph.microsoft.com");
  assert.match(captured[0].pathname, /\/v1\.0\/teams\/team-12345\/channels\/19%3Achannel%40thread\.tacv2\/messages$/);
  assert.equal(captured[2], "POST");
  assert.equal(captured[3].authorization, "Bearer test-oauth-token");
  assert.deepEqual(JSON.parse(captured[4]), { body: { contentType: "text", content: "Hello Asha" } });
  assert.equal(captured[4].includes("test-oauth-token"), false);
});

test("Microsoft Teams workflow node dispatches to its Send message adapter", () => {
  assert.match(source, /else if \(type === "Microsoft Teams"\) \{[\s\S]*?runWorkflowTeamsNode/);
});


test("Slack Get channel history validates configuration and calls the pinned conversations.history endpoint", async () => {
  const helper = source.match(/async function runWorkflowSlackNode\([\s\S]*?\n\}/);
  assert.ok(helper, "Slack adapter should exist");
  let captured = null;
  const run = runInNewContext("(" + helper[0] + ")", {
    URL, Buffer, String, JSON, Set, Error, encodeURIComponent, Number, Array, Object,
    interpolateMcpValue: (value, context) => typeof value === "string" ? value.replace(/\{\{\s*([\w.$\[\]]+)\s*\}\}/g, (_, path) => path.split(".").reduce((current, key) => current == null ? "" : current[key], context) ?? "") : value,
    lookup: async () => [{ address: "93.184.216.34", family: 4 }],
    isPublicAddress: () => true,
    requestPinnedWorkflowHttp: async (...args) => { captured = args; return { statusCode: 200, body: JSON.stringify({ ok: true, messages: [{ ts: "123.45", user: "U12345678", text: "Hello" }], response_metadata: { next_cursor: "next-page" } }) }; },
    runBuiltinTool: async () => ({ delivered: true })
  });
  const env = { HTTP_REQUEST_ALLOWED_HOSTS: "slack.com", HTTP_REQUEST_TOKEN_SLACK_COM: "xoxb-test-token" };
  await assert.rejects(() => run({ appOperation: "Get channel history", appParameters: JSON.stringify({ channelId: "bad", limit: 10 }) }, {}, [], null, { env }), /valid conversation ID/);
  await assert.rejects(() => run({ appOperation: "Get channel history", appParameters: JSON.stringify({ channelId: "C12345678" }) }, {}, [], null, { env: { ...env, HTTP_REQUEST_ALLOWED_HOSTS: "" } }), /HTTP_REQUEST_ALLOWED_HOSTS/);
  const result = await run({ appOperation: "Get channel history", appParameters: JSON.stringify({ channelId: "C12345678", limit: 10 }) }, {}, [], null, { env });
  assert.deepEqual(JSON.parse(JSON.stringify(result.result)), { messages: [{ ts: "123.45", user: "U12345678", text: "Hello" }], nextCursor: "next-page" });
  assert.equal(captured[0].hostname, "slack.com");
  assert.equal(captured[0].pathname, "/api/conversations.history");
  assert.equal(captured[2], "GET");
  assert.equal(captured[3].authorization, "Bearer xoxb-test-token");
  assert.equal(captured[0].searchParams.get("limit"), "10");
  assert.equal(captured[4], null);
});


test("Discord Get messages validates channel IDs and uses pinned bot-authenticated REST transport", async () => {
  const helper = source.match(/async function runWorkflowDiscordNode\([\s\S]*?\n\}/);
  assert.ok(helper, "Discord adapter should exist");
  let captured = null;
  const run = runInNewContext("(" + helper[0] + ")", {
    URL, Buffer, String, JSON, Set, Error, encodeURIComponent, Number, Array, Object,
    interpolateMcpValue: (value, context) => typeof value === "string" ? value.replace(/\{\{\s*([\w.$\[\]]+)\s*\}\}/g, (_, path) => path.split(".").reduce((current, key) => current == null ? "" : current[key], context) ?? "") : value,
    lookup: async () => [{ address: "93.184.216.34", family: 4 }],
    isPublicAddress: () => true,
    requestPinnedWorkflowHttp: async (...args) => { captured = args; return { statusCode: 200, body: JSON.stringify([{ id: "12345678901234567", content: "Hello", timestamp: "2026-12-05T00:00:00Z", author: { id: "23456789012345678", username: "Asha" } }]) }; },
    requestPinnedMcp: async () => ({ statusCode: 204, body: "" })
  });
  const env = { HTTP_REQUEST_ALLOWED_HOSTS: "discord.com", HTTP_REQUEST_TOKEN_DISCORD_COM: "test-bot-token" };
  await assert.rejects(() => run({ appOperation: "Get messages", appParameters: JSON.stringify({ channelId: "../bad" }) }, {}, null, { env }), /valid channel ID/);
  await assert.rejects(() => run({ appOperation: "Get messages", appParameters: JSON.stringify({ channelId: "12345678901234567" }) }, {}, null, { env: { ...env, HTTP_REQUEST_ALLOWED_HOSTS: "" } }), /HTTP_REQUEST_ALLOWED_HOSTS/);
  const result = await run({ appOperation: "Get messages", appParameters: JSON.stringify({ channelId: "12345678901234567", limit: 10 }) }, {}, null, { env });
  assert.deepEqual(JSON.parse(JSON.stringify(result.result)), { messages: [{ id: "12345678901234567", content: "Hello", timestamp: "2026-12-05T00:00:00Z", author: { id: "23456789012345678", username: "Asha" } }] });
  assert.equal(captured[0].hostname, "discord.com");
  assert.equal(captured[0].pathname, "/api/v10/channels/12345678901234567/messages");
  assert.equal(captured[2], "GET");
  assert.equal(captured[3].authorization, "Bot test-bot-token");
  assert.equal(captured[0].searchParams.get("limit"), "10");
  assert.equal(captured[4], null);
});


test("Google Docs Get document validates ID and extracts bounded text via pinned API transport", async () => {
  const helper = source.match(/async function runWorkflowGoogleDocsNode\([\s\S]*?\n\}/);
  assert.ok(helper, "Google Docs adapter should exist");
  let captured = null;
  const run = runInNewContext("(" + helper[0] + ")", {
    URL, Buffer, String, JSON, Set, Error, encodeURIComponent, Object, Array,
    lookup: async () => [{ address: "93.184.216.34", family: 4 }],
    isPublicAddress: () => true,
    requestPinnedWorkflowHttp: async (...args) => { captured = args; return { statusCode: 200, body: JSON.stringify({ documentId: "document-123456", title: "Project Brief", body: { content: [{ paragraph: { elements: [{ textRun: { content: "Hello " } }, { textRun: { content: "Asha\\n" } }] } }] } }) }; }
  });
  const env = { HTTP_REQUEST_ALLOWED_HOSTS: "docs.googleapis.com", HTTP_REQUEST_TOKEN_DOCS_GOOGLEAPIS_COM: "test-oauth-token" };
  await assert.rejects(() => run({ appOperation: "Get document", appResourceId: "../bad" }, {}, null, { env }), /valid document ID/);
  await assert.rejects(() => run({ appOperation: "Get document", appResourceId: "document-123456" }, {}, null, { env: { ...env, HTTP_REQUEST_ALLOWED_HOSTS: "" } }), /HTTP_REQUEST_ALLOWED_HOSTS/);
  const result = await run({ appOperation: "Get document", appResourceId: "document-123456" }, {}, null, { env });
  assert.deepEqual(JSON.parse(JSON.stringify(result.result)), { documentId: "document-123456", title: "Project Brief", text: "Hello Asha\\n" });
  assert.equal(captured[0].hostname, "docs.googleapis.com");
  assert.equal(captured[0].pathname, "/v1/documents/document-123456");
  assert.equal(captured[0].searchParams.get("includeTabsContent"), "true");
  assert.equal(captured[2], "GET");
  assert.equal(captured[3].authorization, "Bearer test-oauth-token");
  assert.equal(captured[4], null);
});

test("Google Docs workflow node dispatches to its read-only document adapter", () => {
  assert.match(source, /else if \(type === "Google Docs"\) \{[\s\S]*?runWorkflowGoogleDocsNode/);
});


test("Google Contacts Search contacts and Get contact use pinned read-only People API requests", async () => {
  const helper = source.match(/async function runWorkflowGoogleContactsNode\([\s\S]*?\n\}/);
  assert.ok(helper, "Google Contacts adapter should exist");
  let captured = null;
  const run = runInNewContext("(" + helper[0] + ")", {
    URL, String, JSON, Set, Error, encodeURIComponent, Object, Array, Number,
    interpolateMcpValue: (value, context) => typeof value === "string" ? value.replace(/\{\{\s*([\w.$\[\]]+)\s*\}\}/g, (_, path) => path.split(".").reduce((current, key) => current == null ? "" : current[key], context) ?? "") : value,
    lookup: async () => [{ address: "93.184.216.34", family: 4 }],
    isPublicAddress: () => true,
    requestPinnedWorkflowHttp: async (...args) => { captured = args; const payload = args[0].pathname.endsWith("searchContacts") ? { results: [{ person: { resourceName: "people/c123456789", names: [{ displayName: "Asha Rao" }], emailAddresses: [{ value: "asha@example.com" }] } }], nextPageToken: "next-page" } : { resourceName: "people/c123456789", names: [{ displayName: "Asha Rao" }] }; return { statusCode: 200, body: JSON.stringify(payload) }; }
  });
  const env = { HTTP_REQUEST_ALLOWED_HOSTS: "people.googleapis.com", HTTP_REQUEST_TOKEN_PEOPLE_GOOGLEAPIS_COM: "test-oauth-token" };
  await assert.rejects(() => run({ appOperation: "Search contacts", appParameters: JSON.stringify({ query: "Asha", pageSize: 101 }) }, {}, null, { env }), /pageSize must be between 1 and 100/);
  await assert.rejects(() => run({ appOperation: "Search contacts", appParameters: JSON.stringify({ query: "Asha" }) }, {}, null, { env: { ...env, HTTP_REQUEST_ALLOWED_HOSTS: "" } }), /HTTP_REQUEST_ALLOWED_HOSTS/);
  const search = await run({ appOperation: "Search contacts", appParameters: JSON.stringify({ query: "Asha", pageSize: 10 }) }, {}, null, { env });
  assert.deepEqual(JSON.parse(JSON.stringify(search.result)), { results: [{ resourceName: "people/c123456789", names: [{ displayName: "Asha Rao", givenName: "", familyName: "" }], emailAddresses: [{ value: "asha@example.com" }], phoneNumbers: [], organizations: [] }], nextPageToken: "next-page" });
  assert.equal(captured[0].hostname, "people.googleapis.com");
  assert.equal(captured[0].pathname, "/v1/people:searchContacts");
  assert.equal(captured[2], "GET");
  assert.equal(captured[3].authorization, "Bearer test-oauth-token");
  assert.equal(captured[0].searchParams.get("readMask"), "names,emailAddresses,phoneNumbers,organizations");
  const get = await run({ appOperation: "Get contact", appResourceId: "people/c123456789" }, {}, null, { env });
  assert.equal(get.result.resourceName, "people/c123456789");
  assert.equal(captured[0].pathname, "/v1/people/c123456789");
  await assert.rejects(() => run({ appOperation: "Get contact", appResourceId: "../private" }, {}, null, { env }), /valid people resource name/);
});

test("Google Contacts workflow node dispatches to its read-only adapter", () => {
  assert.match(source, /else if \(type === "Google Contacts"\) \{[\s\S]*?runWorkflowGoogleContactsNode/);
});


test("HubSpot Search contacts and Get contact use pinned authenticated CRM API requests", async () => {
  const helper = source.match(/async function runWorkflowHubSpotNode\([\s\S]*?\n\}/);
  assert.ok(helper, "HubSpot adapter should exist");
  let captured = null;
  const run = runInNewContext("(" + helper[0] + ")", {
    URL, String, JSON, Set, Error, encodeURIComponent, Object, Array, Number,
    interpolateMcpValue: (value, context) => typeof value === "string" ? value.replace(/\{\{\s*([\w.$\[\]]+)\s*\}\}/g, (_, path) => path.split(".").reduce((current, key) => current == null ? "" : current[key], context) ?? "") : value,
    lookup: async () => [{ address: "93.184.216.34", family: 4 }],
    isPublicAddress: () => true,
    requestPinnedWorkflowHttp: async (...args) => { captured = args; const payload = args[2] === "POST" ? { results: [{ id: "123456", properties: { email: "asha@example.com", firstname: "Asha" } }], paging: { next: { after: "654321" } } } : { id: "123456", properties: { email: "asha@example.com", firstname: "Asha" } }; return { statusCode: 200, body: JSON.stringify(payload) }; }
  });
  const env = { HTTP_REQUEST_ALLOWED_HOSTS: "api.hubapi.com", HTTP_REQUEST_TOKEN_API_HUBSPOT_COM: "test-private-app-token" };
  await assert.rejects(() => run({ appOperation: "Search contacts", appParameters: JSON.stringify({ query: "Asha", limit: 101 }) }, {}, null, { env }), /limit must be between 1 and 100/);
  await assert.rejects(() => run({ appOperation: "Search contacts", appParameters: JSON.stringify({ query: "Asha" }) }, {}, null, { env: { ...env, HTTP_REQUEST_ALLOWED_HOSTS: "" } }), /HTTP_REQUEST_ALLOWED_HOSTS/);
  const search = await run({ appOperation: "Search contacts", appParameters: JSON.stringify({ query: "Asha", limit: 10 }) }, {}, null, { env });
  assert.deepEqual(JSON.parse(JSON.stringify(search.result)), { results: [{ id: "123456", properties: { email: "asha@example.com", firstname: "Asha" } }], nextAfter: "654321" });
  assert.equal(captured[0].hostname, "api.hubapi.com");
  assert.equal(captured[0].pathname, "/crm/v3/objects/contacts/search");
  assert.equal(captured[2], "POST");
  assert.equal(captured[3].authorization, "Bearer test-private-app-token");
  assert.deepEqual(JSON.parse(captured[4]), { query: "Asha", limit: 10, properties: ["email", "firstname", "lastname", "phone", "company"] });
  const get = await run({ appOperation: "Get contact", appResourceId: "123456" }, {}, null, { env });
  assert.equal(get.result.id, "123456");
  assert.equal(captured[0].pathname, "/crm/v3/objects/contacts/123456");
  await assert.rejects(() => run({ appOperation: "Get contact", appResourceId: "../private" }, {}, null, { env }), /valid numeric contact ID/);
});

test("HubSpot workflow node dispatches to its read-only contact adapter", () => {
  assert.match(source, /else if \(type === "HubSpot"\) \{[\s\S]*?runWorkflowHubSpotNode/);
});
