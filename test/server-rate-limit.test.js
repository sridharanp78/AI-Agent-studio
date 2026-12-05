import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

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
  assert.match(source, /"Sort","Limit","Aggregate","Split Out","Remove Duplicates","Transform","Loop"\]\.includes\(type\)\)\s*\{status="blocked"/);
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
  assert.match(source, /\/(auth\|token\|secret\|api\[-_\]\?key)\/i\.test\(name\)/);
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
