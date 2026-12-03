import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../server.js", import.meta.url), "utf8");
const match = source.match(/function reportRequestError\(res, error(?:, status = 500, publicMessage = "Internal server error")?\) \{[\s\S]*?\n\}/);
assert.ok(match, "reportRequestError must exist");
const providerMatch = source.match(/function publicProviderError\(status\) \{[\s\S]*?\n\}/);
assert.ok(providerMatch, "publicProviderError must exist");
const publicProviderError = vm.runInNewContext("(" + providerMatch[0] + ")");

const calls = { response: null, ended: false, logs: [] };
const helper = vm.runInNewContext("(" + match[0] + ")", {
  json: (res, status, body) => { calls.response = { status, body }; },
  console: { error: (...args) => calls.logs.push(args) }
});

test("returns a generic error without exposing internal exception details", () => {
  helper({ headersSent: false }, new Error("database password or SQL detail"));
  assert.equal(calls.response.status, 500);
  assert.equal(calls.response.body.error, "Internal server error");
  assert.equal(JSON.stringify(calls.response).includes("database password"), false);
  assert.equal(calls.logs.length, 1);
});

test("supports safe route-specific status codes and public messages", () => {
  calls.response = null;
  helper({ headersSent: false }, new Error("provider response included a secret"), 502, "Upstream service failed.");
  assert.equal(calls.response.status, 502);
  assert.equal(calls.response.body.error, "Upstream service failed.");
  assert.equal(JSON.stringify(calls.response).includes("secret"), false);
});

test("ends an already-started response without attempting a second JSON response", () => {
  calls.response = null;
  const response = { headersSent: true, writableEnded: false, end: () => { calls.ended = true; } };
  helper(response, new Error("stream failure"));
  assert.equal(calls.response, null);
  assert.equal(calls.ended, true);
});

test("does not end a response that is already finished", () => {
  calls.ended = false;
  const response = { headersSent: true, writableEnded: true, end: () => { calls.ended = true; } };
  helper(response, new Error("late failure"));
  assert.equal(calls.ended, false);
});

test("logs provider identity and HTTP status without returning provider response details", () => {
  assert.match(source, /provider: "anthropic", status: response\.status/);
  assert.match(source, /provider: "gemini", status: response\.status/);
  assert.match(source, /provider: "openai-compatible", status: response\.status/);
});

test("does not expose raw upstream provider error details", () => {
  assert.equal(publicProviderError(500), "The AI provider request failed. Check server-side logs for details.");
  assert.equal(publicProviderError(429), "The AI provider is rate limiting requests. Try again shortly.");
});
